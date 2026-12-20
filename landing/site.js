// Deliberately ephemeral. A visitor can try recovery without installing
// anything, granting permissions or creating persistent website storage.
const draft = document.querySelector('#draft');
const simulate = document.querySelector('#simulate');
const recover = document.querySelector('#recover');
const state = document.querySelector('#state');
const sample = draft.defaultValue;
let saved = sample;

function editing(message) {
  draft.readOnly = false;
  simulate.hidden = false;
  simulate.disabled = !draft.value.trim();
  recover.hidden = true;
  state.textContent = message;
}

draft.addEventListener('input', () => {
  saved = draft.value;
  editing(saved.trim() ? 'Draft saved' : 'Write a reply');
});

simulate.addEventListener('click', () => {
  if (!draft.value.trim()) return;
  saved = draft.value;
  draft.value = '';
  draft.readOnly = true;
  draft.placeholder = 'Your tab closed. The reply box is empty, but a saved version is available.';
  state.textContent = 'Draft found';
  simulate.hidden = true;
  recover.hidden = false;
  recover.focus({ preventScroll: true });
});

recover.addEventListener('click', () => {
  draft.value = saved;
  draft.placeholder = 'Write a sample reply…';
  editing('Draft restored');
  draft.focus({ preventScroll: true });
});

document.querySelector('#reset').addEventListener('click', () => {
  draft.value = saved = sample;
  draft.placeholder = 'Write a sample reply…';
  editing('Draft saved');
});
