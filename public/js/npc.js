// Residents: each agent session is an NPC that lives its day according to its real status.
//   working  → goes indoors to work; look inside by opening the building
//   idle, resting → slacks off at its own front door: a deck chair and a drink, a nap, its phone, a ball
//   awaiting approval → walks to the City Hall entrance and waits for the mayor
//   night    → those not working go home to sleep

import { hash, rand01, route } from './city.js';
import { t } from './i18n.js';

const SHIRTS = ['#e76f51', '#2a9d8f', '#e9c46a', '#577590', '#9b5de5', '#f28482', '#43aa8b', '#f8961e', '#4d908e', '#b56576'];
const HAIR = ['#2b2118', '#5a3825', '#141414', '#8d5524', '#c9a227', '#6b6b6b'];
const SLACK = ['lounge', 'phone', 'ball', 'nap'];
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
    this.slack = SLACK[(this.seed >>> 12) % SLACK.length]; // what it does when it has nothing to do
    this.lounging = false;
    this.reason = null; // why it is waiting at City Hall: 'approval' | 'question' | 'error'
    this.errand = null; // a task was just handed out: 'go' (running to City Hall for the paper) | 'back' (running home with it)
    this.lot = lot;
  }

  home(lot) {
    return { x: lot.door.x + this.slot, y: lot.door.y };
  }

  // A new task for this resident: collect the paper at City Hall (if not already there) and run home with it
  assign(palace) {
    const atHall = Math.hypot(this.pos.x - palace.door.x, this.pos.y - palace.door.y) < 2.5;
    this.mode = 'errand';
    this.hidden = false;
    this.errand = atHall ? 'back' : 'go';
    this.goTo(atHall ? this.home(this.lot) : { x: palace.door.x + this.slot * 0.5, y: palace.door.y });
  }

  move(left) {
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
  }

  desiredMode(env) {
    if (env.petitioners.has(this.id)) return 'petition';
    if (this.agent.status === 'working') return 'work';
    if (env.night) return 'sleep';
    return this.agent.status === 'idle' ? 'wander' : 'rest';
  }

  update(dt, now, lot, env) {
    if (this.errand) {
      this.hidden = false;
      this.lounging = false;
      this.riding = false;
      this.move(3.6 * dt);
      if (!this.path.length) {
        if (this.errand === 'go') {
          this.errand = 'back';
          this.goTo(this.home(lot));
        } else {
          this.errand = null;
          this.mode = null; // home with the paper: back to its normal day
        }
      }
      this.walking = this.errand !== null;
      return;
    }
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
      } else this.goTo(this.home(lot)); // everything else happens at home
    }
    this.lounging = false;

    if (this.path.length) {
      const speed = mode === 'petition' ? 3.2 : mode === 'work' ? 1.8 : 1.1;
      this.move(speed * dt);
      this.walking = this.path.length > 0;
      this.riding = mode === 'petition' && this.walking;
      if (!this.walking) this.pauseUntil = now + 2000 + rand01(this.seed + ++this.steps) * 5000;
      return;
    }

    this.walking = false;
    this.riding = false;
    if (mode === 'sleep' || mode === 'work') {
      this.hidden = true; // indoors: asleep, or at its desk
    } else if (mode === 'wander' || mode === 'rest') {
      this.lounging = true; // nothing to do: slack off by the door
    }
  }

  goTo(target) {
    this.path = route(this.pos, target);
    this.walking = true;
  }

  statusText() {
    if (this.errand) return t(this.errand === 'go' ? 'npc.errand.go' : 'npc.errand.back');
    switch (this.mode) {
      case 'petition':
        return t(this.reason === 'question' ? 'npc.asking' : this.reason === 'error' ? 'npc.trouble' : 'npc.petition');
      case 'work':
        return this.walking ? t('npc.rushing') : t('npc.working');
      case 'sleep':
        return this.hidden ? t('npc.sleeping') : t('npc.goingHome');
      default:
        return this.lounging ? t('npc.slack.' + this.slack) : t('npc.goingHome');
    }
  }
}
