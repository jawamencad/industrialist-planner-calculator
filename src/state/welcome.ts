import { create } from 'zustand';
import { FIRST_PRODUCTION_CHAIN_PROMPT_KEY } from '../calc/tutorials/firstProductionChain';

const KEY = 'industrialist-planner-welcome';
const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };

/** The banner for new visitors. It waits until they finished or skipped the first tutorial. */
export const useWelcome = create<{ shown: boolean }>()(() => ({ shown: !!read(FIRST_PRODUCTION_CHAIN_PROMPT_KEY) && !read(KEY) }));

export function skipFirstPrompt() { try { localStorage.setItem(FIRST_PRODUCTION_CHAIN_PROMPT_KEY, 'seen'); } catch { /* Then it asks. */ } }
export const welcome = () => { if (!read(KEY)) useWelcome.setState({ shown: true }); };
export function dismissWelcome() {
  try { localStorage.setItem(KEY, 'seen'); } catch { /* Then it comes back next time. */ }
  useWelcome.setState({ shown: false });
}
