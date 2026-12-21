import type { CallEvent } from '../../_lib/validators/telephony';

/** The outcome words of « Consigner un appel » (src/lib/constants.ts CALL_OUTCOMES), so both kinds of call read alike. */
function callOutcome(call: CallEvent): string {
  if (call.answeredAt) return 'Répondu';
  return call.voicemail ? 'Messagerie' : 'Pas de réponse';
}

const minutes = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
};

/** The activity a finished call becomes: which way, how long the conversation lasted, where to find it at the provider. */
export function callActivity(
  call: CallEvent,
  providerLabel: string,
): { title: string; description: string; outcome: string; completedAt: number | undefined } {
  const lines = [`Appel passé par ${providerLabel}.`];
  if (call.answeredAt && call.endedAt) {
    lines.push(`Durée : ${minutes(Math.max(0, call.endedAt - call.answeredAt))}`);
  }
  if (call.link) lines.push(`Enregistrement : ${call.link}`);
  return {
    title: call.direction === 'inbound' ? 'Appel entrant' : 'Appel sortant',
    description: lines.join('\n'),
    outcome: callOutcome(call),
    completedAt: call.endedAt,
  };
}
