/**
 * How a service is charged. Kept out of the "use server" actions module
 * because a server-actions file may only export async functions.
 */
export const SERVICE_UNITS = ["fixed", "hourly", "monthly", "annual"] as const;

export type ServiceUnit = (typeof SERVICE_UNITS)[number];

export const UNIT_LABEL: Record<ServiceUnit, string> = {
  fixed: "Fixed fee",
  hourly: "Per hour",
  monthly: "Per month",
  annual: "Per year",
};

export function parseUnit(value: unknown): ServiceUnit {
  return SERVICE_UNITS.includes(value as ServiceUnit) ? (value as ServiceUnit) : "fixed";
}
