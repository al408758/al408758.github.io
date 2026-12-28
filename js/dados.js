const rollBoard = document.getElementById("rollBoard");
const rollStatus = document.getElementById("rollStatus");
const clearRollsButton = document.getElementById("clearRollsButton");
const customDiceForm = document.getElementById("customDiceForm");
const customSidesInput = document.getElementById("customSides");
const fixedDiceButtons = document.querySelectorAll(".dice-button");
const rollColors = ["#DFF3EC", "#C6CDE7", "#DB8F7C", "#F8E3ED", "#E2ABD7"];
const maxVisibleRolls = 12;
const diceBodies = [];
let animationFrame = 0;
let previousFrameTime = 0;

function randomInteger(maximum) {
  const range = 0x100000000;
  const limit = Math.floor(range / maximum) * maximum;
  const randomValue = new Uint32Array(1);
  let value;

  do {
    window.crypto.getRandomValues(randomValue);
    value = randomValue[0];
  } while (value >= limit);

  return (value % maximum) + 1;
}

function findRollPosition() {
  const boardWidth = rollBoard.clientWidth;
  const boardHeight = rollBoard.clientHeight;
  const margin = 56;
  const occupiedPositions = diceBodies
    .filter((body) => rollBoard.contains(body.element))
    .map((body) => ({ x: body.x, y: body.y }));
  let position = { x: boardWidth / 2, y: boardHeight / 2 };

  for (let attempt = 0; attempt < 40; attempt += 1) {
    const x = margin + Math.random() * Math.max(0, boardWidth - margin * 2);
    const y = margin + Math.random() * Math.max(0, boardHeight - margin * 2);
    const separated = occupiedPositions.every((occupied) =>
      Math.hypot(x - occupied.x, y - occupied.y) >= 92
    );

    position = { x, y };
    if (separated) break;
  }

  return position;
}

function updateDicePositions(deltaTime, currentTime) {
  const boardWidth = rollBoard.clientWidth;
  const boardHeight = rollBoard.clientHeight;

  diceBodies.forEach((body) => {
    if (!rollBoard.contains(body.element) || !body.isRolling) return;

    body.x += body.velocityX * deltaTime;
    body.y += body.velocityY * deltaTime;
    body.angle += body.angularVelocity * deltaTime;
    const drag = Math.exp(-body.friction * deltaTime);
    body.velocityX *= drag;
    body.velocityY *= drag;
    body.angularVelocity *= Math.exp(-2.2 * deltaTime);

    if (currentTime >= body.nextFaceChange) {
      body.faceValue.textContent = body.isCoin
        ? (randomInteger(2) === 1 ? "Cara" : "Cruz")
        : String(randomInteger(body.sides));
      body.nextFaceChange = currentTime + 85;
    }

    const horizontalLimit = Math.max(body.radius, boardWidth - body.radius);
    const verticalLimit = Math.max(body.radius, boardHeight - body.radius);

    if (body.x < body.radius) {
      body.x = body.radius;
      body.velocityX = Math.abs(body.velocityX) * 0.78;
      body.velocityY *= 0.94;
    } else if (body.x > horizontalLimit) {
      body.x = horizontalLimit;
      body.velocityX = -Math.abs(body.velocityX) * 0.78;
      body.velocityY *= 0.94;
    }

    if (body.y < body.radius) {
      body.y = body.radius;
      body.velocityY = Math.abs(body.velocityY) * 0.78;
      body.velocityX *= 0.94;
    } else if (body.y > verticalLimit) {
      body.y = verticalLimit;
      body.velocityY = -Math.abs(body.velocityY) * 0.78;
      body.velocityX *= 0.94;
    }
  });

  for (let firstIndex = 0; firstIndex < diceBodies.length; firstIndex += 1) {
    const first = diceBodies[firstIndex];
    if (!rollBoard.contains(first.element)) continue;

    for (let secondIndex = firstIndex + 1; secondIndex < diceBodies.length; secondIndex += 1) {
      const second = diceBodies[secondIndex];
      if (!rollBoard.contains(second.element) || (!first.isRolling && !second.isRolling)) continue;

      const dx = second.x - first.x;
      const dy = second.y - first.y;
      const distance = Math.hypot(dx, dy);
      const minimumDistance = first.radius + second.radius;
      if (distance >= minimumDistance) continue;

      const normalX = distance === 0 ? 1 : dx / distance;
      const normalY = distance === 0 ? 0 : dy / distance;
      const inverseFirstMass = first.isRolling ? 1 : 0;
      const inverseSecondMass = second.isRolling ? 1 : 0;
      const inverseMassSum = inverseFirstMass + inverseSecondMass;
      const overlap = minimumDistance - distance;

      first.x -= normalX * overlap * (inverseFirstMass / inverseMassSum);
      first.y -= normalY * overlap * (inverseFirstMass / inverseMassSum);
      second.x += normalX * overlap * (inverseSecondMass / inverseMassSum);
      second.y += normalY * overlap * (inverseSecondMass / inverseMassSum);

      const relativeVelocity =
        (second.velocityX - first.velocityX) * normalX +
        (second.velocityY - first.velocityY) * normalY;

      if (relativeVelocity < 0) {
        const impulse = -(1 + 0.76) * relativeVelocity / inverseMassSum;
        first.velocityX -= impulse * inverseFirstMass * normalX;
        first.velocityY -= impulse * inverseFirstMass * normalY;
        second.velocityX += impulse * inverseSecondMass * normalX;
        second.velocityY += impulse * inverseSecondMass * normalY;
        first.angularVelocity += (Math.random() - 0.5) * 220;
        second.angularVelocity += (Math.random() - 0.5) * 220;
      }
    }
  }

  diceBodies.forEach((body) => {
    if (!rollBoard.contains(body.element) || !body.isRolling) return;

    const horizontalLimit = Math.max(body.radius, boardWidth - body.radius);
    const verticalLimit = Math.max(body.radius, boardHeight - body.radius);

    if (body.x < body.radius) {
      body.x = body.radius;
      if (body.velocityX < 0) body.velocityX *= -0.78;
    } else if (body.x > horizontalLimit) {
      body.x = horizontalLimit;
      if (body.velocityX > 0) body.velocityX *= -0.78;
    }

    if (body.y < body.radius) {
      body.y = body.radius;
      if (body.velocityY < 0) body.velocityY *= -0.78;
    } else if (body.y > verticalLimit) {
      body.y = verticalLimit;
      if (body.velocityY > 0) body.velocityY *= -0.78;
    }
  });

  diceBodies.forEach((body) => {
    if (!rollBoard.contains(body.element)) return;

    if (body.isRolling && currentTime >= body.stopAt) {
      body.isRolling = false;
      body.velocityX = 0;
      body.velocityY = 0;
      body.angularVelocity = 0;
      body.faceValue.textContent = body.finalText;
      body.element.classList.remove("rolling");
      body.element.classList.add("newest");
      body.element.setAttribute("aria-label", `${body.dieLabel}: ${body.finalText}`);
      rollStatus.textContent = `${body.dieLabel}: ${body.finalText}`;

      while (rollBoard.children.length > maxVisibleRolls) {
        const removedDie = rollBoard.firstElementChild;
        removedDie.remove();
        const removedBodyIndex = diceBodies.findIndex((item) => item.element === removedDie);
        if (removedBodyIndex !== -1) diceBodies.splice(removedBodyIndex, 1);
      }
    }

    body.element.style.setProperty("--roll-x", `${body.x}px`);
    body.element.style.setProperty("--roll-y", `${body.y}px`);
    body.element.style.setProperty("--roll-angle", `${body.angle}deg`);
  });
}

function animateDice(currentTime) {
  if (!previousFrameTime) previousFrameTime = currentTime;
  const deltaTime = Math.min((currentTime - previousFrameTime) / 1000, 0.04);
  previousFrameTime = currentTime;
  updateDicePositions(deltaTime, currentTime);

  if (diceBodies.some((body) => body.isRolling && rollBoard.contains(body.element))) {
    animationFrame = window.requestAnimationFrame(animateDice);
  } else {
    animationFrame = 0;
    previousFrameTime = 0;
  }
}

function makeDie(sides, kind) {
  const position = findRollPosition();
  const result = randomInteger(sides);
  const die = document.createElement("div");
  const face = document.createElement("span");
  const label = document.createElement("span");
  const isCoin = kind === "coin";
  const faceValue = document.createTextNode(
    isCoin ? "…" : String(randomInteger(sides))
  );
  const finalText = isCoin ? (result === 1 ? "Cara" : "Cruz") : String(result);
  const dieLabel = isCoin ? "Moneda" : `D${sides}`;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const angle = Math.random() * Math.PI * 2;
  const speed = reducedMotion ? 100 + Math.random() * 100 : 170 + Math.random() * 760;
  const rollDuration = reducedMotion ? 600 : 1100 + Math.random() * 1700;
  const shapeClass = sides === 8 ? " d8-result" : sides === 12 ? " d12-result" : "";

  die.className = `die-result${isCoin ? " coin-result" : shapeClass} rolling`;
  die.style.setProperty("--roll-x", `${position.x}px`);
  die.style.setProperty("--roll-y", `${position.y}px`);
  die.style.setProperty("--roll-angle", `${Math.round(Math.random() * 360)}deg`);

  if (!isCoin) {
    die.style.setProperty("--die-color", rollColors[(sides - 1) % rollColors.length]);
  }

  face.className = "die-face";
  label.className = "die-kind";
  label.textContent = dieLabel;
  face.append(faceValue, label);
  die.append(face);
  die.setAttribute("role", "img");
  die.setAttribute("aria-label", `${dieLabel} rodando`);

  rollBoard.querySelectorAll(".newest").forEach((item) => item.classList.remove("newest"));
  rollBoard.append(die);
  rollBoard.querySelectorAll(".die-result").forEach((item) => {
    if (item !== die) item.style.opacity = "0.68";
  });
  clearRollsButton.disabled = false;

  diceBodies.push({
    element: die,
    faceValue,
    finalText,
    dieLabel,
    sides,
    isCoin,
    isRolling: true,
    x: position.x,
    y: position.y,
    radius: die.offsetWidth / Math.SQRT2,
    velocityX: Math.cos(angle) * speed,
    velocityY: Math.sin(angle) * speed,
    angularVelocity: (Math.random() < 0.5 ? -1 : 1) * (480 + Math.random() * 1500),
    friction: 1.2 + Math.random() * 1.4,
    stopAt: performance.now() + rollDuration,
    nextFaceChange: performance.now() + 85,
    angle: Math.random() * 360
  });

  if (!animationFrame) {
    previousFrameTime = 0;
    animationFrame = window.requestAnimationFrame(animateDice);
  }
}

fixedDiceButtons.forEach((button) => {
  button.addEventListener("click", () => {
    makeDie(Number(button.dataset.sides), button.dataset.kind);
  });
});

customDiceForm.addEventListener("submit", (event) => {
  event.preventDefault();

  if (!customSidesInput.reportValidity()) return;

  const sides = customSidesInput.valueAsNumber;
  if (!Number.isSafeInteger(sides)) {
    customSidesInput.setCustomValidity("Introduce un número entero válido de caras.");
    customSidesInput.reportValidity();
    return;
  }

  customSidesInput.setCustomValidity("");
  makeDie(sides, "die");
});

customSidesInput.addEventListener("input", () => {
  customSidesInput.setCustomValidity("");
});

clearRollsButton.addEventListener("click", () => {
  if (animationFrame) window.cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  previousFrameTime = 0;
  diceBodies.length = 0;
  rollBoard.replaceChildren();
  clearRollsButton.disabled = true;
  rollStatus.textContent = "Pulsa un botón para lanzar.";
});
