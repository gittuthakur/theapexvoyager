/**
 * Short, context-aware courtesy replies for existing customer conversations.
 * These replies deliberately do not replay old package recommendations or ask
 * trip-discovery questions. New/unknown contacts are still sent to owner review.
 */
export function buildWhatsAppSmallTalkReply(message: string, hasPreviouslySharedOptions = false): string {
  const text = message.replace(/\s+/g, ' ').trim();
  const isHindiOrHinglish = /[\u0900-\u097F]|\b(?:tum|aap|kya|kr|kar|rahe|rhe|ho|hain|kaise|mujhe|hai|shukriya|dhanyavaad)\b/i.test(text);

  if (/^(?:thanks|thank you|thankyou|shukriya|dhanyavaad|dhanyawad|bahut shukriya)[!.\s😊🙏]*$/i.test(text)) {
    return isHindiOrHinglish
      ? 'Aapka swagat hai! 😊 Aur kisi cheez mein madad chahiye ho to bataiye.'
      : "You're welcome! 😊 Let me know if there's anything else I can help with.";
  }

  if (/\b(?:how are you|how's it going|kaise ho|kaisi ho|sab badhiya|sab theek)\b/i.test(text)) {
    return isHindiOrHinglish
      ? 'Main yahin hoon aur aapki madad ke liye ready hoon 😊 Aap bataiye, sab badhiya?'
      : "I'm here and ready to help 😊 How are you doing?";
  }

  if (/\b(?:what are you doing|what r u doing|tum .{0,20}(?:kya|kiya) (?:kar|kr) (?:rahe|rhe) ho|aap .{0,20}kya kar rahe hain|kya kar rahe ho|kya kr rhe ho)\b/i.test(text)) {
    return isHindiOrHinglish
      ? 'Main yahin hoon, The Apex Voyager ki travel planning mein aapki madad ke liye 😊 Aap bataiye, main kya help karun?'
      : "I'm here to help with your travel plans 😊 What can I help you with?";
  }

  if (/^(?:hi|hii+|hello|hey|namaste|namaskar|good morning|good afternoon|good evening|gm|good night|hola|howdy)[!.\s]*$/i.test(text)) {
    return isHindiOrHinglish
      ? hasPreviouslySharedOptions
        ? 'Hello! 😊 Kya aapko pehle share kiye journey options ke baare mein kuch poochna hai, ya main kisi aur cheez mein help karun?'
        : 'Hello! 😊 Bataiye, main aapki kaise madad kar sakta hoon?'
      : hasPreviouslySharedOptions
        ? 'Hello! Would you like to ask anything about the journey options I shared earlier, or can I help with something else?'
        : 'Hello! How can I help you today?';
  }

  return isHindiOrHinglish
    ? 'Ji, bataiye 😊 Main aapki kis tarah madad kar sakta hoon?'
    : 'Of course. What would you like help with?';
}
