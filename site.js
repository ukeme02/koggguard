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
  moveDraft('found');
  simulate.hidden = true;
  recover.hidden = false;
  recover.focus({ preventScroll: true });
});

recover.addEventListener('click', () => {
  draft.value = saved;
  draft.placeholder = 'Write a sample reply…';
  editing('Draft restored');
  moveDraft('restored');
  draft.focus({ preventScroll: true });
});

document.querySelector('#reset').addEventListener('click', () => {
  draft.value = saved = sample;
  draft.placeholder = 'Write a sample reply…';
  editing('Draft saved');
  moveDraft('reset');
});

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const editor = document.querySelector('.window');
function moveDraft(result) {
  editor.dataset.result = result;
  if (reducedMotion.matches || !draft.animate) return;
  draft.animate([{opacity:.28,transform:'translateY(6px)'},{opacity:1,transform:'translateY(0)'}],
    {duration:275,easing:'cubic-bezier(.25,.8,.25,1)'});
  if (result === 'restored') {
    state.animate([{transform:'scale(1)'},{transform:'scale(1.12)'},{transform:'scale(1)'}],{duration:460});
  }
}

// The visual preference only lasts until this page is closed or reloaded.
const material = document.querySelector('.material');
const reducedTransparency = matchMedia('(prefers-reduced-transparency: reduce)');
const contrast = matchMedia('(prefers-contrast: more), (forced-colors: active)');
function glass(enabled) {
  material.hidden = contrast.matches;
  document.documentElement.dataset.material = enabled ? 'glass' : 'solid';
  material.setAttribute('aria-pressed',String(enabled));
  material.title = enabled ? 'Use solid surfaces' : 'Use glass surfaces';
}
const systemMaterial = () => glass(!reducedTransparency.matches && !contrast.matches);
material.addEventListener('click',()=>glass(material.getAttribute('aria-pressed')!=='true'));
reducedTransparency.addEventListener?.('change',systemMaterial);
contrast.addEventListener?.('change',systemMaterial);
systemMaterial();
const nav = document.querySelector('.topbar');
function tintNavigation() { nav.classList.toggle('past', scrollY > 28); }
addEventListener('scroll',tintNavigation,{passive:true});
tintNavigation();

// Follow the pointer only on fine-pointer displays. No background animation loop.
const fine = matchMedia('(hover:hover) and (pointer:fine)');
for (const node of document.querySelectorAll('.button,.platform,.art')) {
  const art = node.classList.contains('art');
  let frame;
  const reset = () => {
    cancelAnimationFrame(frame);
    for(const key of ['--light-x','--light-y','--x','--y']) node.style.removeProperty(key);
  };
  node.addEventListener('pointermove', e => {
    if(!fine.matches || reducedMotion.matches) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const box = node.getBoundingClientRect();
      const x = e.clientX - box.left, y = e.clientY - box.top;
      if(art) {
        node.style.setProperty('--x', (x / box.width - .5)*17 + 'px');
        node.style.setProperty('--y', (y / box.height - .5)*14 + 'px');
      } else {
        node.style.setProperty('--light-x',x+'px');
        node.style.setProperty('--light-y',y+'px');
      }
    });
  },{passive:true});
  node.addEventListener('pointerleave',reset);
  reducedMotion.addEventListener?.('change',reset);
}
