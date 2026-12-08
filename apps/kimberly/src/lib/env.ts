import "server-only";

import { loadEnv } from "@kimberly/config/env";

export const env = loadEnv(process.env);
