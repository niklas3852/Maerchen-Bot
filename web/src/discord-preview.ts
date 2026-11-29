export const discordBot = {
  name: 'Marmelade'
} as const;

export const discordEmbedColors = [
  { value: '#5865F2', label: 'Blau' },
  { value: '#57F287', label: 'Grün' },
  { value: '#FEE75C', label: 'Gelb' },
  { value: '#EB459E', label: 'Pink' },
  { value: '#ED4245', label: 'Rot' },
  { value: '#00B0F4', label: 'Hellblau' },
  { value: '#9B59B6', label: 'Lila' },
  { value: '#1ABC9C', label: 'Türkis' },
  { value: '#E67E22', label: 'Orange' },
  { value: '#2F3136', label: 'Dunkelgrau' }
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
