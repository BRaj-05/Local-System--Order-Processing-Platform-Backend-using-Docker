export async function api(path, token, options = {}) {
  const response = await fetch((process.env.REACT_APP_API_URL || '') + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  if (response.status === 401) window.dispatchEvent(new Event('session-expired'));
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed');
  return data;
}
