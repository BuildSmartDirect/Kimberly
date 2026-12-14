import { serve } from "inngest/next";

import { inngest } from "@/inngest/client";
import { checkAgentHealth } from "@/inngest/health-check";

export const { GET, POST, PUT } = serve({ client: inngest, functions: [checkAgentHealth] });
