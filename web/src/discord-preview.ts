export const discordBot = {
  name: 'AdventsMärchenland'
} as const;

export const discordEmbedColors = [
  { value: '#B52F52', label: 'Marmeladenrot' },
  { value: '#2F6FA3', label: 'Winterblau' },
  { value: '#D4A72C', label: 'Kerzengold' },
  { value: '#286B52', label: 'Tannengrün' },
  { value: '#7A3E63', label: 'Pflaumenbeere' },
  { value: '#C86F3C', label: 'Mandarinenorange' }
] as const;

export const defaultDiscordEmbedColor = discordEmbedColors[0].value;

export function isDiscordImage(mime: string): boolean {
  return mime.startsWith('image/');
}

export function discordTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Vorschau';

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const target = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDistance = Math.round((today - target) / 86_400_000);
  const time = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(date);

  if (dayDistance === 0) return `Today at ${time}`;
  if (dayDistance === 1) return `Yesterday at ${time}`;
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}
