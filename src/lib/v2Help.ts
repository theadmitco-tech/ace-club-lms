/**
 * Help page content that Admin edits: common questions with plain-text answers, and the programme
 * team's email and phone. Until Admin first saves, the built-in questions below are shown.
 */
export type V2HelpQuestion = { question: string; answer: string };
export type V2HelpContent = { questions: V2HelpQuestion[]; email: string; phone: string };
export type V2HelpRecord = { revision: number; content: V2HelpContent; updatedAt: string | null };

export const V2_HELP_LIMITS = { questions: 40, question: 200, answer: 2000, email: 200 } as const;
export const V2_HELP_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const V2_HELP_PHONE = /^\+?[0-9][0-9 ()-]{5,28}[0-9]$/;

export const V2_DEFAULT_HELP_QUESTIONS: V2HelpQuestion[] = [
  { question: 'Why are some of my sessions locked?', answer: 'After you watch most of a recording, or after a live class you were registered for, we ask for quick feedback on that session. Until you send it, the other sessions in that subject pause. The session itself and your other subjects stay open. Sending feedback, or “I didn’t attend” for a live class you missed, reopens everything straight away.' },
  { question: 'How do I join a live class?', answer: 'Open Live classes at the top. A Join class button appears 15 minutes before the class starts. Live classes are for students with a live seat; every recording is available to everyone in the course.' },
  { question: 'The recording for a session isn’t there yet.', answer: 'Recordings are added after the class. You can still give feedback for a class you missed by choosing “I didn’t attend”; you don’t need to watch the recording first.' },
  { question: 'I watched a recording on another site. How do I mark it?', answer: 'Open the recording from its session and press “I’ve watched this recording” when you’re done.' },
  { question: 'Where do I find the weekly schedule?', answer: 'Open Study Plan at the top. It lists every week’s classes, and each class opens its session.' },
];

/** The content when the value is valid, matching the database's own check; otherwise null. */
export function parseV2HelpContent(value: unknown): V2HelpContent | null {
  const content = value as Record<string, unknown> | null;
  if (!content || typeof content !== 'object' || Array.isArray(content) || Object.keys(content).sort().join() !== 'email,phone,questions') return null;
  const { email, phone, questions } = content;
  if (typeof email !== 'string' || (email !== '' && (email.length > V2_HELP_LIMITS.email || !V2_HELP_EMAIL.test(email)))) return null;
  if (typeof phone !== 'string' || (phone !== '' && !V2_HELP_PHONE.test(phone))) return null;
  if (!Array.isArray(questions) || questions.length > V2_HELP_LIMITS.questions) return null;
  for (const item of questions) {
    const q = item as Record<string, unknown> | null;
    if (!q || typeof q !== 'object' || Object.keys(q).sort().join() !== 'answer,question' || typeof q.question !== 'string' || typeof q.answer !== 'string') return null;
    const question = q.question.trim(), answer = q.answer.trim();
    if (!question || question.length > V2_HELP_LIMITS.question || !answer || answer.length > V2_HELP_LIMITS.answer) return null;
  }
  return content as V2HelpContent;
}

/** "+91 98765 43210" becomes a tel: address. */
export const v2HelpPhoneHref = (phone: string) => `tel:${phone.replace(/[^0-9+]/g, '')}`;
