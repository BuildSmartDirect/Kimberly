import pkg from "../../package.json" with { type: "json" };

export interface HealthStatus {
  status: "ok";
  version: string;
  timestamp: string;
}

export function getHealthStatus(now: () => Date = () => new Date()): HealthStatus {
  return {
    status: "ok",
    version: pkg.version,
    timestamp: now().toISOString(),
  };
}
