/** Call from the App's selection confirmation, then open /explore/ after this resolves. */
export async function saveForestSelection({ trainerId, equippedSkin, companionNo }) {
  const response = await fetch('/api/explore/loadout', {
    method: 'PUT',
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      version: 1,
      trainer: { id: trainerId, equippedSkin },
      companion: { no: companionNo },
    }),
  });
  if (response.status !== 204) {
    const body = await response.json().catch(() => null);
    const error = new Error('保存森林关卡选择失败（HTTP ' + response.status + '）');
    error.status = response.status;
    error.code = body?.error ?? 'SAVE_FAILED';
    throw error;
  }
}
