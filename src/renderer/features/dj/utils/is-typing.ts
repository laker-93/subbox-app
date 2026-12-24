// A segmented control is a set of radio inputs: its arrow keys would change the choice,
// so the page's keys (↑/↓, space) win over it, as they do over a button.
export const isTyping = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    !(
        target instanceof HTMLInputElement &&
        (target.type === 'radio' || target.type === 'checkbox')
    ) &&
    (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName));
