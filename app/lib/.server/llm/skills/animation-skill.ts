/**
 * Animation skill system.
 * Grounded in nexu-io/open-design `craft/animation-discipline.md` (Apache-2.0).
 *
 * The model used to *describe* animations without emitting working code. This
 * module ships real, copy-pasteable CSS/JS for each motion pattern and an intent
 * detector so the right patterns are injected into the build system prompt.
 *
 * Discipline applied to every snippet (from open-design):
 *   - Motion earns its place: scroll/entrance/feedback only, never decoration-for-its-own-sake.
 *   - `prefers-reduced-motion: reduce` is MANDATORY and bundled in INTERSECTION_OBSERVER_BASE.
 *   - IntersectionObserver for scroll reveals (never setTimeout chains).
 *   - requestAnimationFrame for continuous canvas motion.
 *   - Accent color comes from `currentColor` / `var(--accent)` — NEVER hardcoded indigo
 *     (#6366f1 is open-design's #1 AI-slop tell).
 *   - Durations stay disciplined: ≤200ms for frequent hovers, ≤500ms for non-navigation.
 */

export type AnimationType =
  | 'scroll_reveal'
  | 'hero_parallax'
  | 'floating_particles'
  | 'gradient_shift'
  | 'typewriter'
  | 'counter_up'
  | 'card_hover_3d'
  | 'cinematic_intro'
  | 'marquee'
  | 'magnetic_button';

/**
 * Shared reduced-motion guard. Every build that uses ANY animation must include
 * this once so transform/parallax motion is stripped for vestibular-sensitive users.
 */
export const REDUCED_MOTION_GUARD = `
/* MANDATORY — strip motion for users who request reduced motion */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}`.trim();

export const ANIMATION_SKILLS: Record<AnimationType, string> = {
  scroll_reveal: `/* SCROLL REVEAL — fade + rise as sections enter the viewport */
.reveal { opacity: 0; transform: translateY(32px); transition: opacity .6s ease, transform .6s ease; }
.reveal.is-visible { opacity: 1; transform: none; }
.reveal:nth-child(2) { transition-delay: .08s; }
.reveal:nth-child(3) { transition-delay: .16s; }
<script>
(function(){
  var io = new IntersectionObserver(function(entries){
    entries.forEach(function(e){
      if (e.isIntersecting){ e.target.classList.add('is-visible'); io.unobserve(e.target); }
    });
  }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
  document.querySelectorAll('.reveal').forEach(function(el){ io.observe(el); });
})();
</script>`,

  hero_parallax: `/* HERO PARALLAX — background drifts slower than scroll */
.parallax-hero { position: relative; overflow: hidden; min-height: 100vh; }
.parallax-bg { position: absolute; inset: -15% 0; background-size: cover; background-position: center;
  will-change: transform; }
.parallax-hero > .parallax-content { position: relative; z-index: 1; }
<script>
(function(){
  var bg = document.querySelector('.parallax-bg');
  if (!bg) return;
  var ticking = false;
  window.addEventListener('scroll', function(){
    if (ticking) return; ticking = true;
    requestAnimationFrame(function(){
      bg.style.transform = 'translateY(' + (window.scrollY * 0.35) + 'px)';
      ticking = false;
    });
  }, { passive: true });
})();
</script>`,

  floating_particles: `/* FLOATING PARTICLES — ambient connected dots, accent-tinted */
#particles-canvas { position: fixed; inset: 0; z-index: 0; pointer-events: none; }
<canvas id="particles-canvas"></canvas>
<script>
(function(){
  var canvas = document.getElementById('particles-canvas');
  if (!canvas || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  var ctx = canvas.getContext('2d'); var particles = []; var raf;
  // Resolve accent from CSS tokens; fall back to a neutral slate (never hardcode indigo).
  var accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#64748b';
  function resize(){ canvas.width = innerWidth; canvas.height = innerHeight; }
  resize(); addEventListener('resize', resize, { passive: true });
  function P(){ this.reset(); }
  P.prototype.reset = function(){
    this.x = Math.random()*canvas.width; this.y = Math.random()*canvas.height;
    this.size = Math.random()*2 + 1; this.sx = (Math.random()-0.5)*0.6; this.sy = (Math.random()-0.5)*0.6;
  };
  P.prototype.step = function(){
    this.x += this.sx; this.y += this.sy;
    if (this.x < 0 || this.x > canvas.width || this.y < 0 || this.y > canvas.height) this.reset();
    ctx.beginPath(); ctx.arc(this.x, this.y, this.size, 0, Math.PI*2);
    ctx.fillStyle = accent; ctx.globalAlpha = 0.5; ctx.fill();
  };
  for (var i=0;i<70;i++) particles.push(new P());
  function frame(){
    ctx.clearRect(0,0,canvas.width,canvas.height);
    particles.forEach(function(p){ p.step(); });
    for (var i=0;i<particles.length;i++){
      for (var j=i+1;j<particles.length;j++){
        var a=particles[i], b=particles[j], d=Math.hypot(a.x-b.x, a.y-b.y);
        if (d < 120){
          ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y);
          ctx.strokeStyle = accent; ctx.globalAlpha = (1 - d/120) * 0.18; ctx.stroke();
        }
      }
    }
    raf = requestAnimationFrame(frame);
  }
  frame();
})();
</script>`,

  gradient_shift: `/* ANIMATED GRADIENT — slow ambient shift between brand tones */
.animated-gradient {
  background: linear-gradient(-45deg, var(--accent, #334155), var(--accent-hover, #1e293b), var(--surface, #0f172a));
  background-size: 300% 300%; animation: gradientShift 14s ease infinite;
}
@keyframes gradientShift { 0%{background-position:0% 50%} 50%{background-position:100% 50%} 100%{background-position:0% 50%} }`,

  typewriter: `/* TYPEWRITER — rotates through phrases in <span data-typewriter='["A","B"]'> */
.tw-caret { border-right: 2px solid currentColor; animation: twBlink 1s steps(1) infinite; }
@keyframes twBlink { 50% { border-color: transparent; } }
<script>
(function(){
  var el = document.querySelector('[data-typewriter]');
  if (!el) return;
  var words; try { words = JSON.parse(el.getAttribute('data-typewriter')||'[]'); } catch(e){ words = []; }
  if (!words.length) return;
  el.classList.add('tw-caret');
  var wi=0, ci=0, del=false;
  (function tick(){
    var w = words[wi];
    el.textContent = w.slice(0, del ? --ci : ++ci);
    if (!del && ci === w.length){ del = true; return setTimeout(tick, 1600); }
    if (del && ci === 0){ del = false; wi = (wi+1) % words.length; }
    setTimeout(tick, del ? 45 : 80);
  })();
})();
</script>`,

  counter_up: `/* COUNT-UP — animates <span data-target='1200' data-suffix='+'> when scrolled into view */
<script>
(function(){
  function run(el){
    var target = parseFloat(el.getAttribute('data-target'))||0;
    var dur = parseInt(el.getAttribute('data-duration')||'1800',10);
    var suffix = el.getAttribute('data-suffix')||''; var t0 = performance.now();
    (function step(now){
      var p = Math.min((now - t0)/dur, 1);
      var ease = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.floor(ease * target).toLocaleString() + suffix;
      if (p < 1) requestAnimationFrame(step);
    })(t0);
  }
  var io = new IntersectionObserver(function(entries){
    entries.forEach(function(e){ if (e.isIntersecting){ run(e.target); io.unobserve(e.target); } });
  }, { threshold: 0.5 });
  document.querySelectorAll('[data-target]').forEach(function(el){ io.observe(el); });
})();
</script>`,

  card_hover_3d: `/* 3D CARD HOVER — subtle tilt toward the cursor */
.card-3d { transition: transform .12s ease; transform-style: preserve-3d; will-change: transform; }
<script>
(function(){
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('.card-3d').forEach(function(card){
    card.addEventListener('mousemove', function(e){
      var r = card.getBoundingClientRect();
      var x = (e.clientX - r.left)/r.width - 0.5, y = (e.clientY - r.top)/r.height - 0.5;
      card.style.transform = 'perspective(800px) rotateY(' + (x*10) + 'deg) rotateX(' + (-y*10) + 'deg) scale(1.02)';
    });
    card.addEventListener('mouseleave', function(){
      card.style.transform = 'perspective(800px) rotateY(0) rotateX(0) scale(1)';
    });
  });
})();
</script>`,

  cinematic_intro: `/* CINEMATIC INTRO — one-shot letterbox reveal, then dismisses (no loop) */
.cinematic-intro { position: fixed; inset: 0; background: #0f0f0f; z-index: 9999;
  display: flex; align-items: center; justify-content: center;
  animation: cinemaOut .7s ease 2.4s forwards; }
.cinematic-logo { opacity: 0; transform: scale(.85);
  animation: cinemaLogoIn .8s cubic-bezier(.22,1,.36,1) .3s forwards; }
@keyframes cinemaOut { to { opacity: 0; visibility: hidden; } }
@keyframes cinemaLogoIn { to { opacity: 1; transform: none; } }`,

  marquee: `/* MARQUEE — continuous logo/text strip; pauses on hover; duplicate content for seamless loop */
.marquee { overflow: hidden; white-space: nowrap; }
.marquee__track { display: inline-flex; gap: 3rem; animation: marqueeScroll 22s linear infinite; }
.marquee:hover .marquee__track { animation-play-state: paused; }
@keyframes marqueeScroll { to { transform: translateX(-50%); } }`,

  magnetic_button: `/* MAGNETIC BUTTON — gentle pull toward cursor for primary CTAs */
.magnetic { transition: transform .2s cubic-bezier(.22,1,.36,1); }
<script>
(function(){
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.querySelectorAll('.magnetic').forEach(function(btn){
    btn.addEventListener('mousemove', function(e){
      var r = btn.getBoundingClientRect();
      btn.style.transform = 'translate(' + ((e.clientX - r.left - r.width/2)*0.25) + 'px,' +
        ((e.clientY - r.top - r.height/2)*0.35) + 'px)';
    });
    btn.addEventListener('mouseleave', function(){ btn.style.transform = 'translate(0,0)'; });
  });
})();
</script>`,
};

/**
 * Detect which animation patterns a project should implement from the user's
 * prompt. scroll_reveal is the baseline for any multi-section page.
 */
export function detectAnimationNeeds(userPrompt: string, isMultiSection = true): AnimationType[] {
  const p = userPrompt.toLowerCase();
  const picks = new Set<AnimationType>();

  if (isMultiSection) {
    picks.add('scroll_reveal');
  }

  if (/\b(particle|network|ai|tech|data|cyber|neural|saas)\b/.test(p)) picks.add('floating_particles');
  if (/\b(hero|landing|parallax|scroll|immersive)\b/.test(p)) picks.add('hero_parallax');
  if (/\b(stat|statistic|number|metric|count|users|customers|%|growth|revenue)\b/.test(p)) picks.add('counter_up');
  if (/\b(card|product|feature|service|portfolio|gallery|team)\b/.test(p)) picks.add('card_hover_3d');
  if (/\b(typing|typewriter|rotating text|headline|tagline)\b/.test(p)) picks.add('typewriter');
  if (/\b(luxury|premium|cinematic|film|movie|launch|reveal|agency)\b/.test(p)) picks.add('cinematic_intro');
  if (/\b(gradient|vibrant|colorful|creative|dynamic)\b/.test(p)) picks.add('gradient_shift');
  if (/\b(logos?|partners?|brands?|clients?|trusted by|press)\b/.test(p)) picks.add('marquee');
  if (/\b(cta|call to action|sign ?up|get started|book|buy)\b/.test(p)) picks.add('magnetic_button');

  return Array.from(picks);
}

/**
 * Build the animation injection block for the system prompt. Empty string when no
 * animations apply so callers can `if (block) push(block)`.
 */
export function buildAnimationInjection(animations: AnimationType[]): string {
  if (animations.length === 0) {
    return '';
  }

  const skillCode = animations
    .map((a) => ANIMATION_SKILLS[a])
    .filter(Boolean)
    .join('\n\n');

  return `
=== ANIMATION SKILLS — IMPLEMENT AS REAL CODE, DO NOT DESCRIBE ===

This project should feel alive. Implement the following motion patterns as ACTUAL
working CSS/JS embedded in the output — never write a sentence describing an
animation without the code that performs it.

${skillCode}

ANIMATION IMPLEMENTATION RULES (open-design discipline):
- Include this reduced-motion guard exactly once in the global CSS:
${REDUCED_MOTION_GUARD}
- Use IntersectionObserver for scroll-triggered reveals — never setTimeout chains.
- Use requestAnimationFrame for canvas / continuous motion; cancel it on teardown.
- Pure CSS + vanilla JS only. No jQuery, GSAP, or CDN animation libs unless asked.
- Accent colors come from var(--accent) / currentColor — NEVER hardcode indigo (#6366f1).
- Keep frequent hovers ≤200ms and non-navigation transitions ≤500ms.
- Looping/ambient motion must be pausable or one-shot; reward bursts fire once.
- will-change: transform on elements that animate position/scale for GPU acceleration.
===
`.trim();
}
