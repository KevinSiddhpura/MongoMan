// News that has to reach somebody while no page is looking, such as an automatic backup that didn't work.
import { randomUUID } from 'node:crypto';

const KEEP = 20;

export class Notices {
  #list = [];

  /** `send` hands the news to the Windows app, which can show it without a page. Without it, an open page has to. */
  constructor(send = null) { this.send = send; }

  add({ title, text = '', bad = true }) {
    const notice = { id: randomUUID(), at: Date.now(), title, text, bad };
    this.#list = [...this.#list, notice].slice(-KEEP);
    // It's still in the list when the window's process is just going away.
    try { this.send?.({ title, text }); } catch { /* A page shows it later. */ }
  }

  /** `native` tells the page that the Windows app shows these itself. */
  view() { return { native: Boolean(this.send), list: this.#list }; }
}
