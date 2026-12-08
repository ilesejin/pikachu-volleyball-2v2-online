// Match presentation only: CSS scales the existing canvas; world coordinates,
// renderer resolution, physics and input timing are never changed here.
export class MatchLayout {
  constructor(renderer) {
    this.renderer = renderer;
    this.root = document.getElementById('flex-container');
    this.court = document.getElementById('game-panel');
    this.history = document.getElementById('chat-history');
    this.composer = document.createElement('div');
    this.composer.id = 'match-chat-composer';
    const speaker = document.getElementById('chat-speaker-label');
    speaker.before(this.composer);
    this.composer.append(speaker, document.getElementById('chat-input-here'));
    this.active = false;
    this.compactOpen = false;
    this.schedule = () => {
      if (!this.active || this.pending) return;
      this.pending = requestAnimationFrame(() => {
        this.pending = null;
        this.measure();
      });
    };
    this.observer = new ResizeObserver(this.schedule);
    for (const element of [
      this.court,
      this.composer,
      document.getElementById('menu-bar'),
    ])
      this.observer.observe(element);
    window.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('resize', this.schedule);
    window.visualViewport?.addEventListener('scroll', this.schedule);
    this.history.addEventListener('toggle', () => {
      if (!this.active) return;
      if (this.wide && !this.history.open) this.history.open = true;
      if (!this.wide) this.compactOpen = this.history.open;
    });
    this.history.querySelector('summary').addEventListener('click', (event) => {
      if (this.active && this.wide) event.preventDefault();
    });
  }
  update(active, connected) {
    if (active === this.active) {
      this.schedule();
      return;
    }
    this.active = active;
    if (active) {
      this.scroll = [window.scrollX, window.scrollY];
      this.lobbyHistoryOpen = this.history.open;
      this.wide = undefined;
      document.documentElement.classList.add('match-view');
      document.body.classList.add('match-view');
      window.scrollTo(0, 0);
      this.measure();
      this.schedule();
    } else {
      if (this.pending) cancelAnimationFrame(this.pending);
      this.pending = null;
      document.documentElement.classList.remove('match-view');
      document.body.classList.remove('match-view');
      this.root.classList.remove('match-sidebar');
      this.root.style.removeProperty('--canvas-width');
      this.root.style.removeProperty('--canvas-height');
      this.history.open = this.lobbyHistoryOpen;
      requestAnimationFrame(() => {
        if (!this.active)
          window.scrollTo(...(connected ? this.scroll : [0, 0]));
      });
    }
  }
  measure() {
    if (!this.active) return;
    const viewport = window.visualViewport;
    const width = viewport?.width || window.innerWidth;
    const height = viewport?.height || window.innerHeight;
    for (const [name, value] of Object.entries({
      width,
      height,
      top: viewport?.offsetTop || 0,
      left: viewport?.offsetLeft || 0,
    })) {
      const property = '--match-' + name,
        pixels = value + 'px';
      if (document.documentElement.style.getPropertyValue(property) !== pixels)
        document.documentElement.style.setProperty(property, pixels);
    }
    const wide = width >= 1000 && height >= 480;
    if (wide !== this.wide) {
      this.wide = wide;
      this.root.classList.toggle('match-sidebar', wide);
      this.history.open = wide || this.compactOpen;
    }
    this.root.style.setProperty(
      '--composer-height',
      this.composer.getBoundingClientRect().height + 'px'
    );
    const bounds = this.court.getBoundingClientRect();
    const ratio = this.renderer.width / this.renderer.height;
    if (
      !bounds.width ||
      !bounds.height ||
      !Number.isFinite(ratio) ||
      ratio <= 0
    )
      return;
    const courtWidth = Math.max(
      1,
      Math.floor(Math.min(bounds.width, bounds.height * ratio))
    );
    const sizes = {
      '--canvas-width': courtWidth + 'px',
      '--canvas-height': courtWidth / ratio + 'px',
    };
    for (const [property, value] of Object.entries(sizes))
      if (this.root.style.getPropertyValue(property) !== value)
        this.root.style.setProperty(property, value);
  }
}
