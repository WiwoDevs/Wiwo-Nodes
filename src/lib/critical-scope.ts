/** Críticos que cuenta la alerta: los de las cuentas del alcance, o todos si no hay alcance (null). */
export function criticalCasesInScope<T extends { accountId: string }>(cases: T[], accountIds: ReadonlySet<string> | null): T[] {
  return accountIds ? cases.filter((item) => accountIds.has(item.accountId)) : cases;
}
