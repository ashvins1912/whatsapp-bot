/** A click-to-chat link only contains a validated business number and the public trigger. */
export function keywordChatLink(phone: string | null | undefined, trigger: string): string | null {
  const digits = (phone || '').replace(/^\+/, '');
  const message = trigger.trim();
  if (!/^[1-9]\d{6,14}$/.test(digits) || !message) return null;
  try {
    return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
  } catch {
    // Malformed Unicode must never break a reply or send to a different destination.
    return null;
  }
}
