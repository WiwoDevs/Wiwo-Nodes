/**
 * «Mis cuentas»: las cuentas que cada persona elige atender (p. ej. Vans, Converse y Steve Madden).
 * Quedan primero y separadas en todos los selectores de cuenta; las demás se siguen viendo.
 * Se usa en Inicio y junto al selector de cuenta de Mensajes y comentarios y DM WhatsApp.
 */
import { useMemo } from "react";
import { Star } from "@phosphor-icons/react";
import type { BrandAccount } from "../types";
import { useMyAccounts } from "../lib/my-accounts";
import { BrandMultiPicker } from "./BrandMultiPicker";

export function MyAccountsPicker({ accounts, onChosen, compact = false }: {
  accounts: BrandAccount[];
  onChosen?: (count: number) => void;
  /** Solo la estrella y el número (barra de los chats, donde el espacio es poco). */
  compact?: boolean;
}) {
  const [myAccountIds, setMyAccountIds] = useMyAccounts();
  const options = useMemo(() => [...accounts]
    .sort((left, right) => left.name.localeCompare(right.name, "es"))
    .map((account) => {
      const handle = (account.accountHandle || account.channels[0]?.username || "").replace(/^@/, "");
      return { id: account.id, name: account.name, detail: handle ? `@${handle}` : undefined };
    }), [accounts]);
  const value = useMemo(() => myAccountIds.filter((id) => accounts.some((account) => account.id === id)), [accounts, myAccountIds]);
  return (
    <div className={`my-accounts-picker${compact ? " my-accounts-picker--compact" : ""}`} title="Mis cuentas: las que eliges atender quedan primero y separadas en el selector de cuenta">
      <BrandMultiPicker
        options={options}
        value={value}
        label="Mis cuentas"
        emptyMeansAll={false}
        emptySummary="Elegir mis cuentas"
        clearLabel="Quitar todas"
        triggerIcon={<Star size={14} weight={value.length ? "fill" : "regular"} aria-hidden="true" />}
        onChange={(next) => {
          // Conserva las elegidas que hoy no se ven (p. ej. una cuenta oculta un tiempo).
          const hidden = myAccountIds.filter((id) => !accounts.some((account) => account.id === id));
          setMyAccountIds([...next, ...hidden]);
          onChosen?.(next.length);
        }}
      />
    </div>
  );
}
