// Edge Function: disparar-campanhas-cron
// Lê agendamentos prontos (next_run_at <= now) das 3 tabelas de campanhas,
// dispara o webhook configurado para cada tipo e recalcula o próximo next_run_at.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

type Origem =
  | "promocoes_goodzap"
  | "recuperacao_clientes"
  | "promocao_aniversario";

type Disparo = {
  origem: Origem;
  id: number;
  next_run_at: string;
  dados: Record<string, unknown>;
};

const ORIGEM_TO_WEBHOOK: Record<Origem, "webhook_promocoes" | "webhook_recuperacao" | "webhook_aniversariantes"> = {
  promocoes_goodzap: "webhook_promocoes",
  recuperacao_clientes: "webhook_recuperacao",
  promocao_aniversario: "webhook_aniversariantes",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  try {
    // 1) Buscar URLs dos webhooks
    const { data: webhooks, error: errWebhooks } = await supabase
      .from("webhooks_campanhas")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (errWebhooks) throw errWebhooks;

    // 2) Buscar disparos prontos
    const { data: disparos, error: errDisparos } = await supabase.rpc(
      "buscar_disparos_prontos",
      { p_limite: 200 },
    );
    if (errDisparos) throw errDisparos;

    const lista = (disparos ?? []) as Disparo[];

    const resultados: Array<{
      origem: string;
      id: number;
      status: "ok" | "erro" | "sem_webhook";
      detalhe?: string;
    }> = [];

    for (const d of lista) {
      const webhookField = ORIGEM_TO_WEBHOOK[d.origem];
      const url = (webhooks as Record<string, string | null> | null)?.[webhookField];

      if (!url) {
        resultados.push({
          origem: d.origem,
          id: d.id,
          status: "sem_webhook",
          detalhe: `Webhook ${webhookField} não configurado`,
        });
        continue;
      }

      const payload = {
        origem: d.origem,
        id: d.id,
        disparado_em: new Date().toISOString(),
        agendado_para: d.next_run_at,
        instancia: (webhooks as Record<string, string | null> | null)?.comunicacao_instancia ?? null,
        apikey: (webhooks as Record<string, string | null> | null)?.comunicacao_apikey ?? null,
        campanha: d.dados,
      };

      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });

        const ok = resp.ok;
        await resp.text(); // consumir body

        // Atualiza ultimo_disparo_at e força recálculo de next_run_at via trigger
        // (UPDATE em qualquer coluna de agendamento dispara tg_atualizar_next_run_at;
        //  para garantir, lemos os campos atuais e os reescrevemos)
        const { data: row, error: errRow } = await supabase
          .from(d.origem)
          .select(
            "agendamento_ativo, agendamento_tipo, agendamento_data_inicio, agendamento_data_final, agendamento_dias_semana, agendamento_horarios, agendamento_timezone",
          )
          .eq("id", d.id)
          .maybeSingle();

        if (errRow) throw errRow;

        const updatePayload: Record<string, unknown> = {
          ultimo_disparo_at: new Date().toISOString(),
        };
        if (row) {
          // Reescreve os mesmos valores para acionar o trigger e recalcular next_run_at
          Object.assign(updatePayload, row);
        }

        const { error: errUpd } = await supabase
          .from(d.origem)
          .update(updatePayload)
          .eq("id", d.id);
        if (errUpd) throw errUpd;

        resultados.push({
          origem: d.origem,
          id: d.id,
          status: ok ? "ok" : "erro",
          detalhe: ok ? `HTTP ${resp.status}` : `HTTP ${resp.status}`,
        });
      } catch (e) {
        resultados.push({
          origem: d.origem,
          id: d.id,
          status: "erro",
          detalhe: (e as Error).message,
        });
      }
    }

    return new Response(
      JSON.stringify({
        total: lista.length,
        resultados,
        executed_at: new Date().toISOString(),
      }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      },
    );
  } catch (e) {
    console.error("Erro disparar-campanhas-cron:", e);
    return new Response(
      JSON.stringify({ error: (e as Error).message }),
      {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 500,
      },
    );
  }
});
