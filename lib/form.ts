/** Lee un campo de texto de un formulario (recortado; '' si falta o no es texto). */
export function text(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value.trim() : '';
}
