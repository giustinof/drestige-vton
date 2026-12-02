/**
 * Restituisce true solo per gli operatori con codice che inizia per "DEV-" (es. DEV-01, DEV-02).
 */
export function isDevWorker(workerOrCode) {
  const code =
    typeof workerOrCode === 'string'
      ? workerOrCode
      : workerOrCode?.code;
  if (!code || typeof code !== 'string') return false;
  return /^DEV-/i.test(code.trim());
}
