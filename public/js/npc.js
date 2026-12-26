// Residents: each agent session is an NPC that lives its day according to its real status.
//   working  → goes indoors to work; look inside by opening the building
//   idle     → strolls the nearby streets
//   resting  → stays near home, moving now and then
//   awaiting approval → walks to the City Hall entrance and waits for the mayor
//   night    → those not working go home to sleep

import { hash, rand01, route, PITCH } from './city.js';
import { t } from './i18n.js';

const SHIRTS = ['#e76f51', '#2a9d8f', '#e9c46a', '#577590', '#9b5de5', '#f28482', '#43aa8b', '#f8961e', '#4d908e', '#b56576'];
const HAIR = ['#2b2118', '#5a3825', '#141414', '#8d5524', '#c9a227', '#6b6b6b'];
const SKIN = ['#f1c9a5', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];

export class Npc {
  constructor(agent, lot) {
    this.id = agent.key;
    this.seed = hash(agent.key);
    this.shirt = SHIRTS[this.seed % SHIRTS.length];
    this.hair = HAIR[(this.seed >>> 4) % HAIR.length];
    this.skin = SKIN[(this.seed >>> 8) % SKIN.length];
    this.slot = (rand01(this.seed) - 0.5) * 1.2; // standing spot at the door, to avoid overlapping
    this.pos = { x: lot.door.x + this.slot, y: lot.door.y };
    this.path = [];
    this.mode = null;
    this.pauseUntil = 0;
    this.walking = false;
    this.facing = 1;
    this.phase = rand01(this.seed + 1) * 10;
    this.hidden = false;
    this.agent = agent;
    this.steps = 0;
    this.head = { x: 1, y: 0 }; // direction of travel, used to point the car
    this.riding = false; // drives to City Hall; everything else is on foot
    this.reason = null; // why it is waiting at City Hall: 'approval' | 'question' | 'error'
  }

  home(lot) {
    return { x: lot.door.x + this.slot, y: lot.door.y };
  }

  desiredMode(env) {
    if (env.petitioners.has(this.id)) return 'petition';
    if (this.agent.status === 'working') return 'work';
    if (env.night) return 'sleep';
    return this.agent.status === 'idle' ? 'wander' : 'rest';
  }

  update(dt, now, lot, env) {
    const mode = this.desiredMode(env);
    if (mode !== this.mode) {
      this.mode = mode;
      this.hidden = false;
      this.pauseUntil = 0;
      if (mode === 'petition') {
        const k = [...env.petitioners].indexOf(this.id);
        // keep the waiting spots in front of City Hall, never out in the intersection
        const off = Math.max(-0.8, Math.min(0.8, (k - (env.petitioners.size - 1) / 2) * 0.4));
        this.goTo({ x: env.palace.door.x + off, y: env.palace.door.y });
      } else if (mode === 'work' || mode === 'sleep') {
        this.goTo(this.home(lot));
      } else {
        this.path = [];
      }
    }

    if (this.path.length) {
      const speed = mode === 'petition' ? 3.2 : mode === 'work' ? 1.8 : 1.1;
      let left = speed * dt;
      while (left > 0 && this.path.length) {
        const t = this.path[0];
        const dx = t.x - this.pos.x;
        const dy = t.y - this.pos.y;
        const d = Math.hypot(dx, dy);
        if (d <= left) {
          this.pos.x = t.x;
          this.pos.y = t.y;
          this.path.shift();
          left -= d;
        } else {
          this.pos.x += (dx / d) * left;
          this.pos.y += (dy / d) * left;
          if (Math.abs(dx - dy) > 0.001) this.facing = dx - dy > 0 ? 1 : -1;
          this.head = Math.abs(dx) > Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
          left = 0;
        }
      }
      this.walking = this.path.length > 0;
      this.riding = mode === 'petition' && this.walking;
      if (!this.walking) this.pauseUntil = now + 2000 + rand01(this.seed + ++this.steps) * 5000;
      return;
    }

    this.walking = false;
    this.riding = false;
    if (mode === 'sleep' || mode === 'work') {
      this.hidden = true; // indoors: asleep, or at its desk
    } else if ((mode === 'wander' || mode === 'rest') && now > this.pauseUntil) {
      const r = rand01(this.seed + ++this.steps);
      const r2 = rand01(this.seed + ++this.steps);
      const reach = mode === 'wander' ? 5 : 1.5;
      const home = this.home(lot);
      const target = { x: home.x + (r - 0.5) * 2 * reach, y: home.y };
      if (mode === 'wander' && r2 < 0.35) target.y += r2 < 0.17 ? PITCH : -PITCH; // detour to the next street over
      target.x = Math.max(env.min + 0.5, Math.min(env.max + 0.5, target.x));
      target.y = Math.max(env.min + 0.5, Math.min(env.max + 0.5, target.y));
      // never stop where a road crosses: move the spot back in front of a lot
      const m = (((target.x % PITCH) + PITCH) % PITCH);
      if (m < 0.2) target.x += 0.2 - m;
      else if (m > 1.8) target.x += m < 2.5 && target.x - (m - 1.8) > env.min + 1 ? 1.8 - m : 3.2 - m;
      if (target.x > env.max) target.x -= 1.4;
      this.goTo(target);
      if (mode === 'rest') this.pauseUntil = now + 8000;
    }
  }

  goTo(target) {
    this.path = route(this.pos, target);
    this.walking = true;
  }

  statusText() {
    switch (this.mode) {
      case 'petition':
        return t(this.reason === 'question' ? 'npc.asking' : this.reason === 'error' ? 'npc.trouble' : 'npc.petition');
      case 'work':
        return this.walking ? t('npc.rushing') : t('npc.working');
      case 'sleep':
        return this.hidden ? t('npc.sleeping') : t('npc.goingHome');
      case 'wander':
        return t('npc.walking');
      default:
        return t('npc.resting');
    }
  }
}
