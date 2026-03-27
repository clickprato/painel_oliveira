import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export type PanelModel = "standard" | "advanced";

const RESTRICTED_ROUTES = ["/relatorios", "/metricas", "/pedidos", "/reservas"];
const ADMIN_BYPASS_ROUTES = ["/reservas"];

export function useModel() {
  const { data: model, isLoading } = useQuery({
    queryKey: ["panel_model"],
    queryFn: async () => {
      // The 'model' column doesn't exist yet in configuracoes_goodzap
      // Default to "advanced" to unlock all features
      return "advanced" as PanelModel;
    },
    staleTime: 1000 * 60 * 5,
  });

  const isAdvanced = model === "advanced";

  const isRouteRestricted = (path: string, isAdmin = false) => {
    if (isAdvanced) return false;
    if (!RESTRICTED_ROUTES.includes(path)) return false;
    if (isAdmin && ADMIN_BYPASS_ROUTES.includes(path)) return false;
    return true;
  };

  return { model: model || "standard", isAdvanced, isLoading, isRouteRestricted, RESTRICTED_ROUTES };
}
