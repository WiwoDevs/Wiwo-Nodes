/**
 * Palabras que disparan la alerta «Crítico» (pedido del usuario, diciembre 2026: «deberían haber
 * ciertas palabras que disparen esa alerta, tales como demanda, leyes, funa, incumplimiento»).
 *
 * Antes un caso era crítico por vías indirectas (la marca «sensible» de la IA en sombra, la categoría
 * «salud», que además calzaba con «saludos», o el riesgo del protocolo) y casos comunes, como una
 * consulta por un crédito, salían críticos. Ahora solo lo es un mensaje abierto del cliente que
 * contiene una de estas palabras o frases. La lista es explícita para que el equipo sepa por qué.
 *
 * El texto se compara en minúsculas y sin tildes; cada patrón exige límite de palabra para que, por
 * ejemplo, «ley» no calce con «leyenda».
 */
export interface CriticalTrigger {
  /** Palabra o frase que se muestra en la interfaz («menciona demanda»). */
  label: string;
  pattern: RegExp;
}

export const CRITICAL_TRIGGERS: CriticalTrigger[] = [
  { label: "demanda", pattern: /\bdemand(a|as|ar|are|aremos|ando|e|en)\b/ },
  { label: "abogado", pattern: /\babogad[oa]s?\b/ },
  { label: "ley", pattern: /\bley(es)?\b/ },
  { label: "legal", pattern: /\b(i?legal(es|mente)?)\b|\baccion(es)? legal(es)?\b/ },
  { label: "Sernac", pattern: /\bsernac\b/ },
  { label: "derechos del consumidor", pattern: /\bderechos? (del|de los|como) consumidor(es)?\b/ },
  { label: "incumplimiento", pattern: /\bincumpli(miento|mientos|r|eron|o|eron|ste|do|da|endo)\b|\bno (han )?cumpli(do|eron|o)\b/ },
  { label: "funa", pattern: /\bfun(a|as|ar|are|aremos|ado|ada|ando)\b/ },
  { label: "exponer", pattern: /\bvoy a (exponer|publicar|viralizar)\b|\blos voy a (exponer|publicar)\b/ },
  { label: "estafa", pattern: /\bestaf(a|as|ar|aron|ador|adores|ada|ado)\b/ },
  { label: "fraude", pattern: /\bfraud(e|es|ulent[oa]s?)\b/ },
  { label: "denuncia", pattern: /\bdenunci(a|as|ar|are|aremos|ando|e)\b/ },
  { label: "querella", pattern: /\bquerell(a|as|ar)\b/ },
  { label: "tribunales", pattern: /\b(tribunal(es)?|juzgado|juicio|fiscalia|carabineros|pdi)\b/ },
  { label: "superintendencia", pattern: /\bsuperintendencia\b/ },
  { label: "amenaza", pattern: /\bamenaz(a|as|ar|o|aron)\b/ },
  { label: "boicot", pattern: /\bboicot\b/ },
  { label: "discriminación", pattern: /\bdiscrimin(acion|ar|aron|ado|ada|atorio|atoria)\b/ },
  { label: "acoso", pattern: /\bacos(o|ar|aron|ador)\b/ },
  { label: "robo", pattern: /\b(robo|robaron|me robaron)\b/ },
];

function plain(text: string): string {
  return text.toLocaleLowerCase("es-CL").normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/**
 * Frases comunes que contienen una palabra gatillo sin ser una amenaza (pedido del usuario,
 * diciembre 2026: «No están las bases legales en el enlace» salía «Crítico · legal»). Se quitan
 * antes de buscar las palabras gatillo; la IA en sombra afina el resto (`criticalReasonOf`).
 */
const BENIGN_PHRASES: RegExp[] = [
  /\bbases? (legal(es)?|del (concurso|sorteo))\b/g,
  /\b(aviso|terminos|condiciones|marco|requisitos?|texto|informacion) legal(es)?\b/g,
  /\b(representante|edad|mayor de edad) legal\b/g,
  /\bterminos y condiciones legales\b/g,
  /\b(es|fue|esta|que) un robo\b(?= (de precio|lo barato|regalado))/g,
];

/** La primera palabra gatillo del texto, o `undefined` si no hay ninguna. */
export function criticalTriggerOf(text: string | undefined): string | undefined {
  if (!text) return undefined;
  const value = BENIGN_PHRASES.reduce((current, phrase) => current.replace(phrase, " "), plain(text));
  return CRITICAL_TRIGGERS.find((trigger) => trigger.pattern.test(value))?.label;
}
