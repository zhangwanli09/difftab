for (const copy of document.querySelectorAll('[data-copy]')) {
  const cmd = copy.querySelector('[data-cmd]');
  const hint = copy.querySelector('[data-hint]');
  let reset;
  hint.hidden = false;
  hint.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(cmd.textContent);
      hint.textContent = 'Copied';
    } catch {
      const range = document.createRange();
      range.selectNodeContents(cmd);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      hint.textContent = 'Selected';
    }
    clearTimeout(reset);
    reset = setTimeout(() => {
      hint.textContent = 'Copy';
    }, 1600);
  });
}
