export class NetworkError extends Error {}

export async function api<T>(
  url: string,
  method = "GET",
  data?: unknown,
): Promise<T> {
  const saving = url.startsWith("projects") && ["POST", "PUT"].includes(method);
  const networkError = () => new NetworkError(saving
    ? "Не вдалося підтвердити збереження. Залиште вкладку відкритою та повторіть спробу після відновлення з’єднання."
    : "Не вдалося отримати відповідь сервера. Перевірте з’єднання та повторіть спробу.");
  const response = await fetch("/api/" + url, {
    method,
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-FotoLab": "studio" },
    body: data === undefined ? undefined : JSON.stringify(data),
  }).catch(() => { throw networkError(); });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const messages: Record<number, string> = {
      401: "Перевірте email і пароль або увійдіть знову.",
      404: "Проєкт уже недоступний.",
      413: "Зображення завелике.",
      429: "Забагато спроб. Зачекайте дві хвилини.",
    };
    throw new Error(
      payload.error ||
        messages[response.status] ||
        "Не вдалося виконати запит.",
    );
  }
  return response.status === 204 ? (undefined as T) : response.json().catch(() => { throw networkError(); });
}
