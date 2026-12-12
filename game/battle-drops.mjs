const occupied = car => car.hp > 0 && !car.empty && !car.removed;
const playerCar = (cars, player) => cars.find(car => car.team === 0 && car.pilot === player && occupied(car));

export class BattleDrops {
  #players;
  #random;
  #tick = 0;
  #turn = 0;
  #sequence = 0;
  #items = [];
  #incoming = [];

  constructor(players, random) {
    this.#players = players;
    this.#random = random;
  }

  begin() {
    this.#tick++;
  }

  #hasRoom(kind, rules) {
    return this.#items.filter(item => item.kind === kind && this.#age(item) < rules.lifeSteps).length < Math.floor(rules.maxPerKind);
  }

  #spawn({ x, y }, kind, tier, height, fallSteps) {
    this.#items.push({ id: ++this.#sequence, x, y, kind, tier, height, fallSteps, born: this.#tick });
  }

  fromObstacle(obstacle, rules) {
    const chance = rules.obstacleChances[obstacle.dropCode] ?? 0;
    if (chance <= 0 || !this.#hasRoom('battery', rules) || (chance < 1 && this.#random() >= chance)) return;
    this.#spawn(obstacle, 'battery', null, rules.obstacleHeight, rules.obstacleFallSteps);
  }

  #schedule(cars, rules) {
    const interval = Math.round(rules.intervalSteps);
    if (interval <= 0 || this.#tick % interval) return;
    const next = this.#turn++ % Math.max(this.#players.length, Math.round(rules.playerSlots), 1);
    const player = this.#players[next];
    if (!player || this.#incoming.some(drop => drop.player === player)) return;
    const car = playerCar(cars, player);
    if (!car || this.#random() >= rules.chance) return;
    const unit = Math.max(1, rules.scoreUnit);
    const jitter = Math.max(0, Math.floor(rules.scoreJitter));
    const score = Math.floor(car.hp / unit) - Math.floor(car.battery / unit) + (rules.vehicleBias[car.kind] ?? 0)
      + Math.floor(this.#random() * jitter * 2) - jitter;
    const kind = score >= 0 ? 'battery' : 'ammo';
    if (!this.#hasRoom(kind, rules)) return;
    const roll = kind === 'ammo' ? this.#random() : 0;
    const tier = kind === 'ammo' ? roll < rules.ammoThresholds[0] ? 0 : roll < rules.ammoThresholds[1] ? 1 : 2 : null;
    this.#incoming.push({ player, carId: car.id, kind, tier, at: this.#tick + Math.max(0, Math.round(rules.deliverySteps)) });
  }

  #deliver(cars, rules) {
    this.#incoming = this.#incoming.filter(drop => {
      const car = playerCar(cars, drop.player);
      if (!car || car.id !== drop.carId) return false;
      if (this.#tick < drop.at) return true;
      if (this.#hasRoom(drop.kind, rules)) this.#spawn(car, drop.kind, drop.tier, rules.height, rules.fallSteps);
      return false;
    });
  }

  #age(item) {
    return this.#tick - item.born;
  }

  #height(item) {
    const left = Math.max(0, 1 - this.#age(item) / Math.max(1, item.fallSteps));
    return item.height * left * left;
  }

  #radius(item, rules) {
    const radius = item.kind === 'battery' ? rules.batteryRadius : rules.ammoRadii[item.tier] ?? rules.batteryRadius;
    return Math.max(1, radius);
  }

  #collector(item, radius, cars, drivers, touches) {
    const car = cars.find(unit => occupied(unit) && touches(unit, item.x, item.y, radius));
    if (car) return car;
    for (const driver of drivers) {
      if (driver.team !== 0 || driver.air || driver.hp <= 0 || driver.removed || !touches(driver, item.x, item.y, radius)) continue;
      const home = cars.find(unit => unit.id === driver.owner && !unit.removed);
      if (home) return home;
    }
    return null;
  }

  #collect(item, car, tuning) {
    if (item.kind === 'battery') {
      car.battery = Math.min(tuning.battle.batteryMax, car.battery + tuning.drops.batteryAmount);
      return;
    }
    const fraction = tuning.drops.ammoFractions[item.tier] ?? 0;
    for (const gun of car.guns) {
      if (gun?.ammo == null) continue;
      const capacity = tuning.weapons[gun.key].ammo;
      if (capacity === undefined) continue;
      gun.ammo = Math.min(capacity, gun.ammo + Math.floor(capacity * fraction));
    }
  }

  advance(cars, drivers, tuning, touches) {
    const rules = tuning.drops;
    this.#items = this.#items.filter(item => {
      if (this.#age(item) >= rules.lifeSteps) return false;
      if (this.#height(item) > 0) return true;
      const car = this.#collector(item, this.#radius(item, rules), cars, drivers, touches);
      if (!car) return true;
      this.#collect(item, car, tuning);
      return false;
    });
    this.#schedule(cars, rules);
    this.#deliver(cars, rules);
  }

  view(rules) {
    return this.#items.map(item => ({
      id: item.id, kind: item.kind, tier: item.tier, x: item.x, y: item.y,
      height: this.#height(item), radius: this.#radius(item, rules), blink: this.#age(item) >= rules.lifeSteps - rules.blinkSteps,
    }));
  }

  incoming(cars) {
    return this.#incoming.flatMap(({ player, carId, kind, tier }) => {
      const car = playerCar(cars, player);
      return car?.id === carId ? [{ player, kind, tier, x: car.x, y: car.y, radius: car.radius }] : [];
    });
  }
}
