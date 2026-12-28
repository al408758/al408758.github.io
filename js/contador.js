const SUPABASE_URL = "https://wtcvawprxmblnuiauixp.supabase.co";
const SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Ind0Y3Zhd3ByeG1ibG51aWF1aXhwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODgyNzA0MzgsImV4cCI6MjEwMzg0NjQzOH0.-tyDzGCQ6k1pJ5Kg-UX0rq9K7uQ_PV4FR2_0lgdRvr8";
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
const MAX_PLAYERS = 100;
const playerColors = ["#DFF3EC", "#E8EDFF", "#FFF0D9", "#F8E3ED", "#DDF2F5"];
const playersList = document.getElementById("playersList");
const addPlayerButton = document.getElementById("addPlayerButton");
const syncStatus = document.getElementById("counterSyncStatus");
const syncMessage = document.getElementById("counterSyncMessage");
const retrySyncButton = document.getElementById("retrySyncButton");

let players = [];
let nextPlayerId = 1;
let currentVersion = null;
let initialized = false;
let pendingSaves = 0;
let writeEpoch = 0;
let saveQueue = Promise.resolve();
let realtimeChannel = null;
let syncRetryAction = null;

function getTextColor(hexColor) {
  const red = parseInt(hexColor.slice(1, 3), 16);
  const green = parseInt(hexColor.slice(3, 5), 16);
  const blue = parseInt(hexColor.slice(5, 7), 16);
  const luminance = (0.299 * red + 0.587 * green + 0.114 * blue) / 255;

  return luminance > 0.55 ? "#3A3550" : "#ffffff";
}

function setSyncStatus(message, state, retryAction = null) {
  syncMessage.textContent = message;
  syncStatus.dataset.state = state;
  retrySyncButton.hidden = !retryAction;
  syncRetryAction = retryAction;
}

function parseCounterState(data) {
  if (
    !data ||
    !Array.isArray(data.jugadores) ||
    data.jugadores.length < 1 ||
    data.jugadores.length > MAX_PLAYERS ||
    !Number.isSafeInteger(data.version) ||
    data.version < 1 ||
    !Number.isFinite(Date.parse(data.ultima_actividad))
  ) {
    throw new Error("Supabase devolvió un estado de marcador no válido.");
  }

  const ids = new Set();
  const loadedPlayers = data.jugadores.map((player) => {
    if (
      !player ||
      !Number.isSafeInteger(player.id) ||
      player.id < 1 ||
      ids.has(player.id) ||
      typeof player.name !== "string" ||
      player.name.length > 30 ||
      !Number.isSafeInteger(player.score) ||
      typeof player.color !== "string" ||
      !/^#[0-9a-f]{6}$/i.test(player.color)
    ) {
      throw new Error("Supabase devolvió datos de jugador no válidos.");
    }

    ids.add(player.id);
    return {
      id: player.id,
      name: player.name,
      score: player.score,
      color: player.color
    };
  });

  return {
    players: loadedPlayers,
    version: data.version,
    reset: data.reiniciado === true
  };
}

function applyCounterState(data) {
  const state = parseCounterState(data);
  players = state.players;
  currentVersion = state.version;
  nextPlayerId = Math.max(...players.map((player) => player.id)) + 1;
  initialized = true;
  renderPlayers();
}

function createButton(text, className, label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = text;
  button.setAttribute("aria-label", label);
  button.addEventListener("click", onClick);
  return button;
}

function reportLoadError(error) {
  console.error("No se pudo cargar el marcador de Supabase:", error);
  const missingSetup = error && error.code === "PGRST202";
  setSyncStatus(
    missingSetup
      ? "Falta configurar la tabla y las funciones de Supabase. Ejecuta contador-supabase.sql."
      : "No se pudo cargar el marcador. Comprueba la conexión y la configuración de Supabase.",
    "error",
    initializeCounter
  );
}

async function initializeCounter() {
  setSyncStatus("Conectando con Supabase...", "loading");

  try {
    const { data, error } = await supabaseClient.rpc("cargar_contadores");
    if (error) throw error;
    applyCounterState(data);

    setSyncStatus(
      data.reiniciado
        ? "Han pasado 24 horas sin uso: el marcador se ha reiniciado."
        : "Marcador sincronizado con Supabase.",
      data.reiniciado ? "warning" : "saved"
    );
    subscribeToUpdates();
  } catch (error) {
    reportLoadError(error);
  }
}

function subscribeToUpdates() {
  if (realtimeChannel) {
    supabaseClient.removeChannel(realtimeChannel);
  }

  realtimeChannel = supabaseClient
    .channel("contador-partida")
    .on(
      "postgres_changes",
      {
        event: "UPDATE",
        schema: "public",
        table: "contador_partida",
        filter: "id=eq.1"
      },
      (payload) => {
        if (!initialized || pendingSaves > 0) return;

        try {
          if (payload.new.version <= currentVersion) return;
          applyCounterState({
            jugadores: payload.new.jugadores,
            ultima_actividad: payload.new.ultima_actividad,
            version: Number(payload.new.version)
          });
          setSyncStatus("Marcador actualizado desde otro dispositivo.", "saved");
        } catch (error) {
          console.error("No se pudo aplicar el cambio remoto:", error);
          setSyncStatus("Se recibió un marcador remoto no válido.", "error");
        }
      }
    )
    .subscribe((status, error) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        console.error("Falló la sincronización en tiempo real:", error);
        setSyncStatus(
          "No se pudo activar la sincronización en tiempo real; los cambios aún se guardan.",
          "warning",
          subscribeToUpdates
        );
      }
    });
}

function persistPlayers() {
  if (!initialized) return Promise.resolve();

  const snapshot = players.map((player) => ({ ...player }));
  const requestEpoch = writeEpoch;
  pendingSaves += 1;
  setSyncStatus("Guardando cambios...", "loading");

  saveQueue = saveQueue
    .catch(() => {})
    .then(async () => {
      if (requestEpoch !== writeEpoch) {
        pendingSaves -= 1;
        return;
      }

      const { data, error } = await supabaseClient.rpc("guardar_contadores", {
        p_jugadores: snapshot,
        p_version: currentVersion
      });

      if (error) throw error;

      if (!data || !Array.isArray(data.jugadores)) {
        throw new Error("Supabase devolvió una respuesta de guardado no válida.");
      }

      if (!data.guardado) {
        writeEpoch += 1;
        applyCounterState(data);
        pendingSaves -= 1;
        setSyncStatus(
          data.reiniciado
            ? "Han pasado 24 horas sin uso: el marcador se ha reiniciado."
            : "El marcador cambió en otro dispositivo. Se cargaron los datos más recientes; repite el último cambio si hace falta.",
          "warning"
        );
        return;
      }

      currentVersion = data.version;
      pendingSaves -= 1;

      if (pendingSaves === 0) {
        setSyncStatus("Cambios guardados en Supabase.", "saved");
      }
    })
    .catch((error) => {
      pendingSaves = Math.max(0, pendingSaves - 1);
      console.error("No se pudo guardar el marcador en Supabase:", error);
      setSyncStatus(
        "No se pudieron guardar los cambios. Revisa la conexión e inténtalo de nuevo.",
        "error",
        persistPlayers
      );
    });

  return saveQueue;
}

function updateScore(player, scoreElement, errorElement, amount) {
  const nextScore = player.score + amount;

  if (!Number.isSafeInteger(nextScore)) {
    errorElement.textContent = "Puntuación fuera del límite permitido.";
    return;
  }

  player.score = nextScore;
  scoreElement.textContent = String(player.score);
  scoreElement.setAttribute("aria-label", `Puntos: ${player.score}`);
  errorElement.textContent = "";
  persistPlayers();
}

function createPlayerCard(player) {
  const card = document.createElement("article");
  card.className = "player-card";
  card.style.setProperty("--player-color", player.color);
  card.style.setProperty("--player-ink", getTextColor(player.color));

  const header = document.createElement("div");
  header.className = "player-header";

  const nameInput = document.createElement("input");
  nameInput.className = "player-name";
  nameInput.type = "text";
  nameInput.maxLength = 30;
  nameInput.value = player.name;
  nameInput.setAttribute("aria-label", "Nombre del jugador");
  nameInput.addEventListener("input", () => {
    player.name = nameInput.value;
    const accessibleName = player.name.trim() || "este jugador";
    removeButton.setAttribute("aria-label", `Eliminar a ${accessibleName}`);
    colorInput.setAttribute("aria-label", `Color de ${accessibleName}`);
    amountInput.setAttribute("aria-label", `Cantidad de puntos para ${accessibleName}`);
  });
  nameInput.addEventListener("change", persistPlayers);

  const colorLabel = document.createElement("label");
  colorLabel.className = "player-color-label";
  colorLabel.textContent = "Color";

  const colorInput = document.createElement("input");
  colorInput.className = "player-color";
  colorInput.type = "color";
  colorInput.value = player.color;
  colorInput.setAttribute("aria-label", `Color de ${player.name}`);
  colorInput.addEventListener("input", () => {
    player.color = colorInput.value;
    card.style.setProperty("--player-color", player.color);
    card.style.setProperty("--player-ink", getTextColor(player.color));
  });
  colorInput.addEventListener("change", persistPlayers);
  colorLabel.append(colorInput);

  const removeButton = createButton(
    "",
    "delete-player-button",
    `Eliminar a ${player.name}`,
    () => {
      if (players.length === 1) return;
      const playerIndex = players.indexOf(player);
      if (playerIndex === -1) return;
      players.splice(playerIndex, 1);
      renderPlayers();
      persistPlayers();
    }
  );
  removeButton.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3"></path></svg>';
  removeButton.disabled = players.length === 1;
  removeButton.title = players.length === 1
    ? "Debe quedar al menos un jugador"
    : "Eliminar jugador";

  header.append(nameInput, colorLabel, removeButton);

  const scoreElement = document.createElement("div");
  scoreElement.className = "player-score";
  scoreElement.textContent = String(player.score);
  scoreElement.setAttribute("aria-label", `Puntos: ${player.score}`);
  scoreElement.setAttribute("aria-live", "polite");

  const scoreButtons = document.createElement("div");
  scoreButtons.className = "score-buttons";

  [-5, -1, 1, 5].forEach((amount) => {
    const sign = amount > 0 ? "+" : "";
    scoreButtons.append(
      createButton(
        `${sign}${amount}`,
        "score-button",
        `${sign}${amount} puntos`,
        () => updateScore(player, scoreElement, errorElement, amount)
      )
    );
  });

  const customScore = document.createElement("div");
  customScore.className = "custom-score";

  const amountInput = document.createElement("input");
  amountInput.className = "custom-score-input";
  amountInput.type = "number";
  amountInput.min = "1";
  amountInput.step = "1";
  amountInput.value = "1";
  amountInput.required = true;
  amountInput.setAttribute("aria-label", `Cantidad de puntos para ${player.name}`);
  amountInput.addEventListener("input", () => amountInput.setCustomValidity(""));

  customScore.append(
    createButton("−", "custom-score-button", "Restar la cantidad indicada", () => {
      if (!amountInput.reportValidity()) return;
      const amount = amountInput.valueAsNumber;
      if (!Number.isSafeInteger(amount)) {
        amountInput.setCustomValidity("Introduce una cantidad entera válida.");
        amountInput.reportValidity();
        return;
      }
      updateScore(player, scoreElement, errorElement, -amount);
    }),
    amountInput,
    createButton("+", "custom-score-button", "Sumar la cantidad indicada", () => {
      if (!amountInput.reportValidity()) return;
      const amount = amountInput.valueAsNumber;
      if (!Number.isSafeInteger(amount)) {
        amountInput.setCustomValidity("Introduce una cantidad entera válida.");
        amountInput.reportValidity();
        return;
      }
      updateScore(player, scoreElement, errorElement, amount);
    })
  );

  const footer = document.createElement("div");
  footer.className = "player-footer";

  const hint = document.createElement("span");
  hint.className = "score-hint";
  hint.textContent = "Puntos personalizados";

  const errorElement = document.createElement("span");
  errorElement.className = "score-error";
  errorElement.setAttribute("role", "status");

  footer.append(hint, errorElement);
  card.append(header, scoreElement, scoreButtons, customScore, footer);
  return card;
}

function renderPlayers() {
  playersList.replaceChildren(...players.map(createPlayerCard));
  addPlayerButton.disabled = !initialized || players.length >= MAX_PLAYERS;
  addPlayerButton.title = players.length >= MAX_PLAYERS
    ? "Se ha alcanzado el límite de 100 jugadores"
    : "";
}

addPlayerButton.addEventListener("click", () => {
  if (!initialized || players.length >= MAX_PLAYERS) return;
  const playerNumber = nextPlayerId;
  players.push({
    id: nextPlayerId,
    name: `Jugador ${playerNumber}`,
    score: 0,
    color: playerColors[(nextPlayerId - 1) % playerColors.length]
  });
  nextPlayerId += 1;
  renderPlayers();
  persistPlayers();
});

retrySyncButton.addEventListener("click", async () => {
  if (!syncRetryAction) return;
  retrySyncButton.disabled = true;
  try {
    await syncRetryAction();
  } finally {
    retrySyncButton.disabled = false;
  }
});

initializeCounter();
