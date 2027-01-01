// Decides when a spoken answer is over, so that the founder never has to press a button.

/** Silence that ends an answer. Recognised words arrive about half a second late, which is included. */
const PAUSE_MS = 3_500;
/** A plain "yes" or "no" to the check needs no long wait. */
const REPLY_MS = 1_200;
/** How long the check waits for a reply before moving on. */
const NO_REPLY_MS = 6_000;
/** After "wait" or "let me think". */
const THINKING_MS = 12_000;
/** Fewer words than this are more likely a pause than an answer. */
const SHORT_ANSWER = 5;

/** The check itself: being asked aloud, asked, or answered with "not yet". */
export type Check = { state: 'none' } | { state: 'asking' | 'asked' | 'thinking'; answer: string; line: string };
export const NO_CHECK: Check = { state: 'none' };

/** `answer` is what to send or keep, without the reply to the check. */
export type Step = { after: number; do: 'send' | 'ask' | 'wait' | 'repeat'; answer: string };

const UNFINISHED =
  /\b(and|or|but|so|because|since|if|when|while|although|though|then|also|plus|like|um+|uh+|er+|hmm+|well|the|a|an|to|of|for|from|with|in|on|at|by|about|than|that|which|who|our|my|your|their|its|is|are|was|were|will|would|we|we're|we've|i|i'm|they|you know|i mean|i think|such as|as well as)$/i;
const COMPLETE_SHORT = /\b(don't know|do not know|not sure|no idea|can't say|haven't|have not|skip|pass|next question)\b/i;
/** Said on its own, this asks for the question again; anything harder goes to Dot as a message. */
const REPEAT = /^(?:(?:sorry|um|uh|wait|hey|dot|please) )*(?:(?:can|could|would) you (?:please )?)?(?:repeat(?: that| the question| it)?|say (?:that|it) again|come again|pardon(?: me)?|what was (?:that|the question)(?: again)?|what did you say)(?: please| dot)*$/i;
/** The founder asking Dot something, however short it is. */
const ASKS_DOT = /^(?:(?:sorry|um|uh|wait|so|okay|dot) )*(?:what do you|what does|what are you|what is|what's|which one|where did|where is|where does|how do you mean|can you|could you|do you mean|i don't (?:understand|follow|get)|i do not (?:understand|follow|get))\b/i;
/** A question to Dot is complete sooner than an answer is. */
const ASKED_MS = 2_000;

const DONE = /^(yes|yeah|yep|yup|ya|ok|okay|sure|correct|right|done|i'm done|i am done|finished|that's it|that is it|that's all|that is all|that's everything|that is everything|nothing else|nothing more|move on|go ahead|next|next question|please|all|it is|thanks|thank you|dot)$/i;
const MORE = /^(no|nope|not yet|wait|hold on|one second|one sec|one minute|one moment|a second|a minute|just a second|just a minute|give me a second|give me a minute|let me think|i'm thinking|not done|i'm not done|still thinking|there's more|there is more|dot)$/i;

const plain = (text: string) => text.toLowerCase().replace(/’/g, "'").replace(/[.,!?…]/g, '').replace(/\s+/g, ' ').trim();

/** True when every part of the reply is one of the phrases, such as "yes that's it". */
function isOnly(reply: string, phrases: RegExp): boolean {
  const words = reply.split(' ');
  for (let start = 0; start < words.length; ) {
    let end = Math.min(words.length, start + 5);
    while (end > start && !phrases.test(words.slice(start, end).join(' '))) end -= 1;
    if (end === start) return false;
    start = end;
  }
  return true;
}

export function soundsFinished(answer: string): boolean {
  const text = plain(answer);
  if (COMPLETE_SHORT.test(text) || (ASKS_DOT.test(text) && text.split(' ').length > 2)) return true;
  return text.split(' ').length >= SHORT_ANSWER && !UNFINISHED.test(text);
}

/** What to do if nothing more is heard. Null while there is nothing to wait for. */
export function nextStep(draft: string, check: Check): Step | null {
  const heard = draft.trim();
  if (!heard || check.state === 'asking') return null;
  if (check.state !== 'none') {
    const reply = heard.startsWith(check.answer) ? plain(heard.slice(check.answer.length)) : '';
    if (!reply && heard === check.answer) {
      return check.state === 'asked' ? { after: NO_REPLY_MS, do: 'send', answer: heard } : { after: THINKING_MS, do: 'ask', answer: heard };
    }
    if (reply && isOnly(reply, DONE)) return { after: REPLY_MS, do: 'send', answer: check.answer };
    if (reply && isOnly(reply, MORE)) return { after: REPLY_MS, do: 'wait', answer: check.answer };
  }
  const said = plain(heard);
  if (REPEAT.test(said)) return { after: REPLY_MS, do: 'repeat', answer: heard };
  if (ASKS_DOT.test(said) && soundsFinished(said)) return { after: ASKED_MS, do: 'send', answer: heard };
  return { after: PAUSE_MS, do: soundsFinished(heard) ? 'send' : 'ask', answer: heard };
}
