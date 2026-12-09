const base = (import.meta.env.VITE_ACADEMY_API_URL || '').replace(/\/$/, '');
const support = 'trenorosoporte@gmail.com';
export async function askTradingAssistant(question: string, accessToken?: string): Promise<string> {
  try {
    const response = await fetch(base + '/api/academy/ai/chat', {
      method: 'POST', credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
      body: JSON.stringify({ question }),
      signal: AbortSignal.timeout(70000)
    });
    const result = await response.json();
    if (typeof result.answer !== 'string') throw new Error('Invalid response');
    const sources = Array.isArray(result.sources) ? result.sources.map((s: {lesson: string, startSeconds: number}) => {
      const seconds = Math.max(0, Math.floor(s.startSeconds));
      return s.lesson + ' · ' + Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    }) : [];
    return result.answer + (sources.length ? '\n\nMaterial de tu mentoría:\n' + sources.join('\n') : '');
  } catch {
    return 'No se pudo consultar al tutor. Contactá a ' + support + '.';
  }
}
