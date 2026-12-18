interface WelcomeConversationState {
  welcomeMessageSentAt?: Date | string | null;
  leadId?: string | null;
  history?: readonly { role: 'user' | 'assistant'; content?: string }[] | null;
}

/** Send the introductory thank-you only on the first real customer reply, never on returning chats. */
export function shouldSendFirstCustomerThankYou(conversation: WelcomeConversationState): boolean {
  return !conversation.welcomeMessageSentAt &&
    !conversation.leadId &&
    !(conversation.history ?? []).some(item => item.role === 'assistant');
}

export function firstCustomerThankYouText(customerMessage: string): string {
  const usesHindi = /[\u0900-\u097F]|\b(?:mujhe|hum|chahiye|jana|hai|hain|kijiye|bataiye)\b/i.test(customerMessage);
  return usesHindi
    ? 'The Apex Voyager India se judne ke liye dhanyavaad! 😊'
    : 'Thank you for contacting The Apex Voyager India! 😊';
}
