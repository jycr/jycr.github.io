(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const logEl = $("log-container");
  const role = document.body.dataset.role || "initiator";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const MAGIC = [0x57, 0x52, 0x54, 0x43];
  const QR_HEADER_SIZE = 14;
  const MAX_QR_BYTES = 2953;
  let pc = null;
  let channel = null;
  let localSdp = "";
  let cameraStream = null;
  let savedCameraDeviceId = "environment";
  let scanTimer = 0;
  let scanTicks = 0;
  let scanAttempts = 0;
  let lastScanLog = 0;
  let lastQrFrameKey = "";
  let lastQrFrameAt = 0;
  let lastProcessedQrKey = "";

  function log(message, level = "info") {
    const line = document.createElement("div");
    line.className = `log-line ${level === "error" ? "error" : level === "warn" ? "warn" : ""}`;
    line.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
    logEl.append(line);
    logEl.scrollTop = logEl.scrollHeight;
    console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](message);
  }

  function setWorkflow(text) {
    const node = $("workflow-status");
    if (node) node.textContent = text;
  }

  window.addEventListener("error", (event) => {
    log(`window.error: ${event.message} (${event.filename}:${event.lineno}:${event.colno})`, "error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    log(`unhandledrejection: ${errorText(event.reason)}`, "error");
  });

  function errorText(error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }

  function loadCameraConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem("canal.cameraConfig") || "null");
      if (!saved) return;
      savedCameraDeviceId = typeof saved.deviceId === "string" ? saved.deviceId : "environment";
      if (["640x480", "1280x720", "1920x1080"].includes(saved.resolution)) {
        $("camera-resolution").value = saved.resolution;
      }
    } catch (error) {
      log(`Configuration caméra locale illisible: ${errorText(error)}`, "error");
    }
  }

  function saveCameraConfig() {
    const config = {
      deviceId: $("camera-device").value || "environment",
      resolution: $("camera-resolution").value
    };
    savedCameraDeviceId = config.deviceId;
    localStorage.setItem("canal.cameraConfig", JSON.stringify(config));
  }

  async function refreshCameraDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) {
      $("camera-zoom-status").textContent = "La liste des caméras n’est pas disponible dans ce navigateur.";
      return;
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    const currentSelection = $("camera-device").value;
    const selected = currentSelection === "environment" && savedCameraDeviceId !== "environment"
      ? savedCameraDeviceId
      : currentSelection || savedCameraDeviceId;
    const cameras = devices.filter((device) => device.kind === "videoinput");
    $("camera-device").replaceChildren(new Option("Automatique (caméra arrière)", "environment"));
    if (cameras.length === 0) {
      if (selected !== "environment") {
        $("camera-device").add(new Option("Caméra mémorisée (liste indisponible)", selected));
        $("camera-device").value = selected;
      }
      return;
    }
    cameras.forEach((device, index) => {
      const label = device.label || `Caméra ${index + 1}`;
      $("camera-device").add(new Option(label, device.deviceId));
    });
    if (selected !== "environment" && cameras.some((device) => device.deviceId === selected)) {
      $("camera-device").value = selected;
    } else if (selected !== "environment") {
      $("camera-device").add(new Option("Caméra mémorisée (non listée)", selected));
      $("camera-device").value = selected;
    } else {
      $("camera-device").value = "environment";
    }
  }

  function updateCameraZoomControl(track) {
    const slider = $("camera-zoom");
    const status = $("camera-zoom-status");
    const capabilities = track.getCapabilities?.();
    const zoom = capabilities?.zoom;
    if (!zoom || typeof zoom.min !== "number" || typeof zoom.max !== "number" || zoom.max <= zoom.min) {
      slider.disabled = true;
      status.textContent = "Le zoom réglable n’est pas pris en charge par cette caméra.";
      return;
    }
    slider.min = String(zoom.min);
    slider.max = String(zoom.max);
    slider.step = String(zoom.step || 0.1);
    const currentZoom = track.getSettings().zoom;
    slider.value = String(typeof currentZoom === "number" ? currentZoom : zoom.min);
    slider.disabled = false;
    status.textContent = `Zoom disponible : ${zoom.min}× à ${zoom.max}×.`;
  }

  function setStatus(id, text, level = "info") {
    const node = $(id);
    node.textContent = text;
    node.className = `status${level === "warn" ? " warn" : level === "error" ? " error" : ""}`;
  }

  function readConfig() {
    const config = {
      timeout: Math.max(500, Math.min(60000, Number($("ice-timeout").value) || 8000)),
      policy: $("ice-policy").value,
      stun: $("stun-url").value.trim(),
      host: $("turn-host").value.trim(),
      port: Number($("turn-port").value) || 3478,
      transport: $("turn-transport").value,
      username: $("turn-user").value,
      credential: $("turn-password").value,
      excludeMdns: $("filter-mdns").checked,
      excludeHost: $("filter-host").checked,
      excludeIPv6: $("filter-ipv6").checked
    };
    return config;
  }

  function saveConfig() {
    const config = readConfig();
    localStorage.setItem("canal.iceConfig", JSON.stringify(config));
    log("Configuration ICE enregistrée dans localStorage.");
  }

  function loadConfig() {
    try {
      const saved = JSON.parse(localStorage.getItem("canal.iceConfig") || "null");
      if (!saved) return;
      $("ice-timeout").value = saved.timeout ?? 8000;
      $("ice-policy").value = saved.policy === "relay" ? "relay" : "all";
      $("stun-url").value = saved.stun ?? "stun:stun.l.google.com:19302";
      $("turn-host").value = saved.host ?? "";
      $("turn-port").value = saved.port === 3478 ? "" : (saved.port ?? "");
      $("turn-transport").value = saved.transport ?? "udp";
      $("turn-user").value = saved.username ?? "";
      $("turn-password").value = saved.credential ?? "";
      $("filter-mdns").checked = saved.excludeMdns ?? true;
      $("filter-host").checked = saved.excludeHost ?? false;
      $("filter-ipv6").checked = saved.excludeIPv6 ?? false;
      log("Configuration ICE restaurée depuis localStorage.");
    } catch (error) {
      log(`Configuration locale illisible: ${errorText(error)}`, "error");
    }
  }

  function makeIceServers(config) {
    const servers = [];
    if (config.stun) servers.push({ urls: config.stun });
    if (config.host) {
      const scheme = config.transport === "tls" ? "turns" : "turn";
      const port = config.transport === "tls" && !$("turn-port").value ? 443 : config.port;
      const transport = config.transport === "tls" ? "tcp" : config.transport;
      const url = `${scheme}:${config.host}:${port}?transport=${transport}`;
      if (!config.username || !config.credential) {
        throw new Error("Un identifiant et un mot de passe sont requis pour TURN.");
      }
      servers.push({ urls: url, username: config.username, credential: config.credential });
      log(`Serveur TURN configuré: ${scheme}:${config.host}:${port} (${transport}).`);
    }
    return servers;
  }

  function candidateType(line) {
    const match = line.match(/\btyp\s+([a-z]+)/i);
    return match ? match[1].toLowerCase() : "";
  }

  function filterSdpCandidates(sdp, config, label) {
    const seen = new Set();
    const result = [];
    let kept = 0;
    let removed = 0;
    for (const line of sdp.split(/\r?\n/)) {
      if (!line.startsWith("a=candidate:")) {
        result.push(line);
        continue;
      }
      const type = candidateType(line);
      const isRelay = type === "relay";
      const isMdns = /\.local(?:\s|$)/i.test(line);
      const address = line.split(/\s+/)[4] || "";
      const isIPv6 = address.includes(":");
      const duplicate = seen.has(line);
      const excluded = !isRelay && (
        (config.excludeMdns && isMdns) ||
        (config.excludeHost && type === "host") ||
        (config.excludeIPv6 && isIPv6)
      );
      if (duplicate || excluded) {
        removed++;
        log(`${label}: candidat ${duplicate ? "dupliqué" : `filtré (${type || "inconnu"})`}: ${line}`, "warn");
        continue;
      }
      seen.add(line);
      result.push(line);
      kept++;
    }
    log(`${label}: candidats conservés=${kept}, retirés=${removed}.`);
    return result.join("\r\n").replace(/(?:\r\n)+$/, "") + "\r\n";
  }

  function stripSdpForQr(sdp) {
    const allowedExact = new Set(["v=", "s=", "t="]);
    const kept = [];
    for (const line of sdp.split(/\r?\n/)) {
      if (!line) continue;
      if (allowedExact.has(line.slice(0, 2)) ||
          /^o=/.test(line) ||
          /^m=application\b/.test(line) ||
          /^c=IN\b/.test(line) ||
          /^a=(?:ice-ufrag|ice-pwd|fingerprint|setup|mid|sctp-port|max-message-size):/.test(line) ||
          /^a=candidate:/.test(line)) {
        kept.push(line);
      }
    }
    return kept.join("\r\n") + "\r\n";
  }

  async function compressSdpToBinary(sdp) {
    if (!("CompressionStream" in window)) throw new Error("CompressionStream n’est pas disponible dans ce navigateur.");
    let stream;
    try {
      stream = new CompressionStream("deflate-raw");
    } catch (error) {
      throw new Error(`Compression deflate-raw indisponible: ${errorText(error)}`);
    }
    const compressed = await new Response(new Blob([encoder.encode(sdp)]).stream().pipeThrough(stream)).arrayBuffer();
    return new Uint8Array(compressed);
  }

  async function decompressSdp(binary) {
    if (!("DecompressionStream" in window)) throw new Error("DecompressionStream n’est pas disponible dans ce navigateur.");
    let stream;
    try {
      stream = new DecompressionStream("deflate-raw");
    } catch (error) {
      throw new Error(`Décompression deflate-raw indisponible: ${errorText(error)}`);
    }
    const result = await new Response(new Blob([binary]).stream().pipeThrough(stream)).arrayBuffer();
    return decoder.decode(result);
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function writeU32(view, offset, value) { view.setUint32(offset, value, false); }

  function packBinaryQr(binary, type = 0) {
    if (!(binary instanceof Uint8Array)) throw new TypeError("packBinaryQr attend un Uint8Array.");
    if (binary.length > 0xffffffff) throw new Error("Les données compressées sont trop volumineuses.");
    const packet = new Uint8Array(QR_HEADER_SIZE + binary.length);
    packet.set(MAGIC, 0);
    packet[4] = 1;
    packet[5] = type === 1 ? 1 : 0;
    const view = new DataView(packet.buffer);
    writeU32(view, 6, binary.length);
    writeU32(view, 10, crc32(binary));
    packet.set(binary, QR_HEADER_SIZE);
    log(`Paquet QR unique préparé: ${packet.length} octets binaires, correction L.`);
    return packet;
  }

  function bytesToHex(bytes, limit = QR_HEADER_SIZE) {
    return Array.from(bytes.subarray(0, limit), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
  }

  function unpackBinaryQr(packet) {
    if (!(packet instanceof Uint8Array)) throw new TypeError("Paquet QR non binaire.");
    log(`Détection brute: ${packet.length} octets; en-tête hex=${bytesToHex(packet)}.`);
    if (packet.length < QR_HEADER_SIZE) {
      log(`Rejet d’en-tête: longueur ${packet.length} < ${QR_HEADER_SIZE}.`, "warn");
      return null;
    }
    if (!MAGIC.every((byte, index) => packet[index] === byte) || packet[4] !== 1 || packet[5] > 1) {
      log(`Rejet d’en-tête: magic/version/type invalides (${bytesToHex(packet, 6)}).`, "warn");
      return null;
    }
    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const length = view.getUint32(6, false);
    const checksum = view.getUint32(10, false);
    const type = packet[5];
    if (length !== packet.length - QR_HEADER_SIZE) {
      log(`Rejet d’en-tête: longueur annoncée=${length}, données reçues=${packet.length - QR_HEADER_SIZE}.`, "warn");
      return null;
    }
    const binary = packet.slice(QR_HEADER_SIZE);
    if (crc32(binary) !== checksum) {
      log("Erreur de décodage QR: checksum invalide.", "error");
      return null;
    }
    log(`Paquet QR valide (${binary.length} octets compressés, type=${type ? "réponse" : "offre"}).`);
    return { binary, type };
  }

  function binaryToBase64(bytes) {
    let binaryString = "";
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
      binaryString += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + 0x8000)));
    }
    return btoa(binaryString);
  }

  function base64ToBinary(encoded) {
    const raw = atob(encoded);
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index++) bytes[index] = raw.charCodeAt(index);
    return bytes;
  }

  function renderQr(packet) {
    if (typeof qrcode !== "function") throw new Error("La bibliothèque qrcode-generator n’a pas été chargée.");
    if (packet.length > MAX_QR_BYTES) {
      throw new Error(`Le contenu dépasse la capacité d’un QR unique (maximum ${MAX_QR_BYTES} octets au niveau L). Utilisez le copier-coller Base64.`);
    }
    qrcode.stringToBytes = (text) => Array.from(text, (character) => character.charCodeAt(0) & 0xff);
    const qr = qrcode(0, "L");
    let binaryString = "";
    for (let offset = 0; offset < packet.length; offset += 0x8000) {
      binaryString += String.fromCharCode(...packet.subarray(offset, Math.min(packet.length, offset + 0x8000)));
    }
    qr.addData(binaryString, "Byte");
    try {
      qr.make();
    } catch (error) {
      throw new Error(`Impossible de générer un QR unique: ${errorText(error)}. Utilisez le copier-coller Base64.`);
    }
    const canvas = $("qr-canvas");
    const context = canvas.getContext("2d");
    const modules = qr.getModuleCount();
    const quiet = 4;
    const cell = Math.floor(canvas.width / (modules + quiet * 2));
    const drawn = cell * (modules + quiet * 2);
    const margin = Math.floor((canvas.width - drawn) / 2) + cell * quiet;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#000";
    for (let row = 0; row < modules; row++) {
      for (let column = 0; column < modules; column++) {
        if (qr.isDark(row, column)) context.fillRect(margin + column * cell, margin + row * cell, cell, cell);
      }
    }
    $("qr-status").textContent = `QR unique · niveau L · ${packet.length} octets`;
  }

  function drawQrPlaceholder() {
    const canvas = $("qr-canvas");
    const context = canvas.getContext("2d");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#52636a";
    context.font = "600 16px system-ui, sans-serif";
    context.textAlign = "center";
    context.fillText("Le code QR apparaîtra ici", canvas.width / 2, canvas.height / 2);
  }

  function showQr(packet, binary, type) {
    $("base64-data").value = `WRTC1:${type ? "A" : "O"}:${binaryToBase64(binary)}`;
    try {
      renderQr(packet);
    } catch (error) {
      drawQrPlaceholder();
      $("qr-status").textContent = "QR indisponible — copiez le code Base64";
      throw error;
    }
    log(`QR unique affiché: ${packet.length} octets binaires; niveau de correction L.`);
  }

  function resetQrOutput() {
    $("base64-data").value = "";
    $("qr-status").textContent = "Un seul QR sera généré";
    drawQrPlaceholder();
  }

  async function prepareLocalDescription(description, type) {
    const filtered = filterSdpCandidates(description.sdp, readConfig(), type ? "Réponse" : "Offre");
    const stripped = stripSdpForQr(filtered);
    localSdp = stripped;
    const binary = await compressSdpToBinary(stripped);
    const packet = packBinaryQr(binary, type);
    showQr(packet, binary, type);
    log(`${type ? "Réponse" : "Offre"} SDP: ${encoder.encode(description.sdp).length} octets avant élagage; ${encoder.encode(stripped).length} après; ${binary.length} compressés.`);
  }

  function createPeerConnection(config = readConfig()) {
    if (pc) {
      pc.onicecandidate = null;
      pc.oniceconnectionstatechange = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    channel = null;
    pc = new RTCPeerConnection({
      iceServers: makeIceServers(config),
      iceTransportPolicy: config.policy
    });
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        const c = event.candidate;
        const type = candidateType(`a=${c.candidate}`);
        log(`ICE candidat local: ${type || "inconnu"} ${c.protocol || ""} ${c.address || ""}:${c.port || ""}${c.candidate?.includes(".local") ? " mDNS" : ""}.`);
        if (type === "srflx" || type === "relay") setStatus("ice-status", `Candidat utile collecté (${type})`);
      } else {
        log("ICE candidat local: fin de la collecte.");
      }
    };
    pc.onicegatheringstatechange = () => log(`iceGatheringState=${pc.iceGatheringState}.`);
    pc.oniceconnectionstatechange = () => {
      log(`iceConnectionState=${pc.iceConnectionState}.`);
      updateStats();
    };
    pc.onconnectionstatechange = () => {
      log(`connectionState=${pc.connectionState}.`);
      updateStats();
    };
    pc.ondatachannel = (event) => attachDataChannel(event.channel);
    return pc;
  }

  function attachDataChannel(dataChannel) {
    channel = dataChannel;
    channel.onopen = () => {
      log(`RTCDataChannel ouvert (${channel.protocol || "protocole par défaut"}).`);
      setWorkflow("Discussion connectée. Vous pouvez envoyer des messages.");
      $("chat-input").disabled = false;
      $("send-message").disabled = false;
      updateStats();
    };
    channel.onclose = () => {
      log("RTCDataChannel fermé.");
      $("chat-input").disabled = true;
      $("send-message").disabled = true;
    };
    channel.onerror = (event) => log(`RTCDataChannel error: ${event.message || "erreur inconnue"}`, "error");
    channel.onmessage = (event) => appendMessage("Pair", String(event.data));
  }

  function waitForIceGathering(peer, timeout) {
    if (peer.iceGatheringState === "complete") return Promise.resolve("complete");
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        peer.removeEventListener("icegatheringstatechange", onState);
        resolve(result);
      };
      const onState = () => {
        if (peer.iceGatheringState === "complete") finish("complete");
      };
      const timer = setTimeout(() => {
        const sdp = peer.localDescription?.sdp || "";
        const useful = /a=candidate:[^\r\n]*\btyp\s+(?:srflx|relay)\b/i.test(sdp);
        if (useful) {
          log(`Timeout ICE (${timeout} ms): candidat srflx/relay déjà collecté; continuation non bloquante avec la description partielle.`, "warn");
        } else {
          log(`Timeout ICE (${timeout} ms): aucun candidat srflx/relay; continuation avec les candidats disponibles.`, "warn");
        }
        finish(useful ? "timeout-useful" : "timeout-no-useful");
      }, timeout);
      peer.addEventListener("icegatheringstatechange", onState);
    });
  }

  async function finalizeLocalDescription(peer, type) {
    const timeout = readConfig().timeout;
    setStatus("ice-status", "Collecte ICE…");
    log(`Collecte ICE démarrée (timeout ${timeout} ms).`);
    const outcome = await waitForIceGathering(peer, timeout);
    await prepareLocalDescription(peer.localDescription, type);
    setStatus("ice-status", `Description prête (${outcome})`, outcome.startsWith("timeout") ? "warn" : "info");
    setWorkflow(type
      ? "Réponse prête : montrez ce QR à la personne qui a créé la discussion."
      : "Invitation prête : faites scanner ce QR par la personne qui rejoint.");
  }

  async function createOffer() {
    resetQrOutput();
    setWorkflow("Création de l’invitation et collecte des candidats réseau…");
    try {
      const peer = createPeerConnection();
      attachDataChannel(peer.createDataChannel("chat", { ordered: true }));
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      log("Offre locale installée; collecte ICE en cours.");
      await finalizeLocalDescription(peer, 0);
    } catch (error) {
      setStatus("ice-status", `Erreur: ${errorText(error)}`, "error");
      log(`Création de l’offre impossible: ${errorText(error)}`, "error");
    }
  }

  async function importRemoteSdp(sdp, type) {
    if (!sdp || !/^v=0\r?\n/.test(sdp)) throw new Error("Le SDP décodé est vide ou invalide (ligne v=0 absente).");
    const peer = pc ?? createPeerConnection();
    if (type === 0) {
      resetQrOutput();
      if (peer.signalingState !== "stable") {
        createPeerConnection();
      }
      const target = pc;
      await target.setRemoteDescription({ type: "offer", sdp });
      log("Offre distante appliquée.");
      setWorkflow("Invitation reçue. Préparation de votre code de réponse…");
      const answer = await target.createAnswer();
      await target.setLocalDescription(answer);
      if (!channel) log("En attente du RTCDataChannel de l’offre.");
      await finalizeLocalDescription(target, 1);
      return;
    }
    if (!pc) throw new Error("Aucune connexion locale : créez d’abord une offre pour recevoir une réponse.");
    await pc.setRemoteDescription({ type: "answer", sdp });
    log("Réponse distante appliquée.");
    setWorkflow("Réponse reçue. Établissement de la connexion…");
    updateStats();
  }

  async function processBinary(binary, type, source) {
    try {
      log(`Décompression de ${binary.length} octets (${source}).`);
      const sdp = await decompressSdp(binary);
      if (!/^v=0\r?\n/.test(sdp)) throw new Error("Le contenu décompressé n’est pas un SDP v=0.");
      log(`SDP décodé: ${encoder.encode(sdp).length} octets, type=${type ? "réponse" : "offre"}.`);
      await importRemoteSdp(sdp, type);
    } catch (error) {
      log(`Erreur de décodage/import: ${errorText(error)}`, "error");
      throw error;
    }
  }

  function appendMessage(from, text) {
    const line = document.createElement("div");
    line.className = "message";
    const label = document.createElement("strong");
    label.textContent = `${from}: `;
    line.append(label, document.createTextNode(text));
    $("messages").append(line);
    $("messages").scrollTop = $("messages").scrollHeight;
  }

  function sendMessage() {
    const input = $("chat-input");
    const text = input.value.trim();
    if (!text || !channel || channel.readyState !== "open") return;
    channel.send(text);
    appendMessage("Moi", text);
    input.value = "";
  }

  async function updateStats() {
    if (!pc) return;
    const lines = [
      `iceConnectionState: ${pc.iceConnectionState}`,
      `connectionState: ${pc.connectionState}`,
      `signalingState: ${pc.signalingState}`,
      `RTCDataChannel: ${channel?.readyState || "—"}`
    ];
    try {
      const stats = await pc.getStats();
      let pair = null;
      stats.forEach((report) => {
        if (report.type === "candidate-pair" && (report.selected || report.nominated && report.state === "succeeded")) pair = report;
      });
      if (pair) {
        const local = stats.get(pair.localCandidateId);
        const remote = stats.get(pair.remoteCandidateId);
        const route = [local?.candidateType, local?.protocol, local?.address, remote?.candidateType, remote?.protocol, remote?.address].filter(Boolean).join(" → ");
        lines.push(`Protocole: ${local?.protocol || remote?.protocol || "—"}`);
        lines.push(`Route ICE: ${route || "indisponible"}`);
        lines.push(`RTT: ${typeof pair.currentRoundTripTime === "number" ? `${(pair.currentRoundTripTime * 1000).toFixed(1)} ms` : "—"}`);
        log(`Paire ICE sélectionnée: ${route || "route inconnue"}; RTT=${pair.currentRoundTripTime ?? "—"} s.`);
      }
    } catch (error) {
      log(`Lecture des statistiques WebRTC impossible: ${errorText(error)}`, "warn");
    }
    $("connection-stats").textContent = lines.join("\n");
  }

  function handleFrame(frame) {
    const now = Date.now();
    const frameKey = `${frame.length}:${bytesToHex(frame)}`;
    if (frameKey === lastQrFrameKey && now - lastQrFrameAt < 1200) return;
    lastQrFrameKey = frameKey;
    lastQrFrameAt = now;
    const result = unpackBinaryQr(frame);
    if (!result) return;
    const decodedKey = `${result.type}:${crc32(result.binary)}`;
    if (decodedKey === lastProcessedQrKey) return;
    lastProcessedQrKey = decodedKey;
    stopCamera();
    $("camera-status").textContent = "QR lu; caméra arrêtée. Décodage…";
    void processBinary(result.binary, result.type, "QR");
  }

  function scanLoop() {
    if (!cameraStream) return;
    const video = $("camera-video");
    const canvas = $("scan-canvas") || document.createElement("canvas");
    canvas.id = "scan-canvas";
    const context = canvas.getContext("2d", { willReadFrequently: true });
    scanTimer = window.setTimeout(() => {
      scanTicks++;
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        scanAttempts++;
        try {
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const code = typeof jsQR === "function" ? jsQR(image.data, image.width, image.height, { inversionAttempts: "dontInvert" }) : null;
          if (code) {
            const binary = code.binaryData ? new Uint8Array(code.binaryData) : Uint8Array.from(code.data, (character) => character.charCodeAt(0) & 0xff);
            log(`Détection QR brute #${scanAttempts}: ${binary.length} octets; ticks=${scanTicks}; dataLen=${code.data.length}; hex=${bytesToHex(binary)}.`);
            handleFrame(binary);
          } else if (Date.now() - lastScanLog > 5000) {
            log(`jsQR: aucune détection; ticks=${scanTicks}, essais=${scanAttempts}.`);
            lastScanLog = Date.now();
          }
        } catch (error) {
          log(`Erreur jsQR/décodage image: ${errorText(error)}`, "error");
        }
      } else if (Date.now() - lastScanLog > 3000) {
        log(`Caméra prête, attente des images; ticks=${scanTicks}.`);
        lastScanLog = Date.now();
      }
      scanLoop();
    }, 240);
  }

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("getUserMedia indisponible; utilisez HTTPS ou localhost.");
    if (cameraStream) stopCamera();
    const [width, height] = $("camera-resolution").value.split("x").map(Number);
    const deviceId = $("camera-device").value;
    const video = {
      width: { ideal: width },
      height: { ideal: height },
      ...(deviceId === "environment" ? { facingMode: { ideal: "environment" } } : { deviceId: { exact: deviceId } })
    };
    log(`Ouverture caméra: ${deviceId === "environment" ? "arrière automatique" : "appareil sélectionné"}, résolution souhaitée ${width}x${height}.`);
    cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    try {
      const tracks = cameraStream.getVideoTracks();
      log(`Résolution caméra obtenue: ${tracks.map((track) => {
        const settings = track.getSettings();
        return `${settings.width || "?"}x${settings.height || "?"}${settings.deviceId ? ` (id ${settings.deviceId})` : ""}`;
      }).join(", ")}.`);
      $("camera-video").srcObject = cameraStream;
      await $("camera-video").play();
      $("start-camera").disabled = true;
      $("stop-camera").disabled = false;
      $("camera-status").textContent = "Caméra active; analyse limitée à un essai toutes les 240 ms.";
      updateCameraZoomControl(tracks[0]);
      void refreshCameraDevices().catch((error) => {
        log(`Actualisation des caméras impossible: ${errorText(error)}`, "warn");
      });
      scanTicks = 0;
      scanAttempts = 0;
      lastQrFrameKey = "";
      lastProcessedQrKey = "";
      scanLoop();
    } catch (error) {
      cameraStream.getTracks().forEach((track) => track.stop());
      cameraStream = null;
      $("camera-video").srcObject = null;
      throw error;
    }
  }

  function stopCamera() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = 0;
    if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    $("camera-video").srcObject = null;
    $("start-camera").disabled = false;
    $("stop-camera").disabled = true;
    $("camera-zoom").disabled = true;
    $("camera-zoom-status").textContent = "Le zoom sera disponible si la caméra le permet.";
    $("camera-status").textContent = `Caméra arrêtée; ticks=${scanTicks}, essais jsQR=${scanAttempts}.`;
    log(`Caméra arrêtée après ${scanTicks} ticks et ${scanAttempts} essais jsQR.`);
  }

  async function importBase64() {
    const value = $("incoming-data").value.trim();
    if (!value) throw new Error("Collez d’abord un code Base64 ou un SDP.");
    if (/^v=0\r?\n/.test(value)) {
      const type = pc?.signalingState === "have-local-offer" ? 1 : 0;
      log("SDP texte brut détecté; type déterminé d’après l’état local.");
      await importRemoteSdp(value, type);
      return;
    }
    const match = value.match(/^WRTC1:([OA]):([\s\S]+)$/);
    if (!match) throw new Error("Format inconnu. Attendu: WRTC1:O:<Base64> ou WRTC1:A:<Base64>.");
    const binary = base64ToBinary(match[2].replace(/\s/g, ""));
    await processBinary(binary, match[1] === "A" ? 1 : 0, "Base64");
  }

  async function testCycle() {
    const sample = [
      "v=0",
      "o=- 123456 2 IN IP4 127.0.0.1",
      "s=-",
      "t=0 0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "c=IN IP4 0.0.0.0",
      "a=ice-ufrag:AbCd",
      "a=ice-pwd:0123456789012345678901",
      "a=fingerprint:sha-256 00:11:22:33",
      "a=setup:actpass",
      "a=mid:0",
      "a=sctp-port:5000",
      "a=max-message-size:262144",
      "a=candidate:1 1 udp 2122260223 192.0.2.1 50000 typ host",
      "a=candidate:1 1 udp 2122260223 192.0.2.1 50000 typ host",
      "a=candidate:2 1 udp 1686052607 198.51.100.1 50001 typ srflx raddr 0.0.0.0 rport 0",
      "a=candidate:3 1 udp 16777215 203.0.113.1 50002 typ relay raddr 0.0.0.0 rport 0",
      "a=candidate:4 1 udp 1234567890 2001:db8::1 50003 typ host",
      "a=candidate:5 1 udp 1234567890 abc.local 50004 typ host",
      "a=unrelated:strip-me"
    ].join("\r\n") + "\r\n";
    const originalBytes = encoder.encode(sample).length;
    const filtered = filterSdpCandidates(sample, readConfig(), "Test");
    const stripped = stripSdpForQr(filtered);
    const strippedBytes = encoder.encode(stripped).length;
    const compressed = await compressSdpToBinary(stripped);
    const packet = packBinaryQr(compressed, 0);
    const decoded = unpackBinaryQr(packet);
    if (!decoded) throw new Error("Le paquet QR unique n’a pas pu être décodé.");
    const restoredSdp = await decompressSdp(decoded.binary);
    const valid = /^v=0\r?\n/.test(restoredSdp) &&
      decoded.type === 0 &&
      /m=application\b/.test(restoredSdp) &&
      /a=ice-ufrag:/.test(restoredSdp) &&
      /a=ice-pwd:/.test(restoredSdp) &&
      !/unrelated:strip-me/.test(restoredSdp) &&
      /typ relay/.test(restoredSdp);
    const ratio = originalBytes ? (compressed.length / originalBytes * 100).toFixed(1) : "0.0";
    log(`Test cycle QR unique: avant=${originalBytes} octets; SDP élagué=${strippedBytes}; compressé=${compressed.length}; ratio=${ratio}%; paquet=${packet.length} octets; correction L; SDP reconstruit=${valid ? "VALIDE" : "INVALIDE"}.`, valid ? "info" : "error");
    if (!valid) throw new Error("Le SDP reconstruit n’a pas passé la validation.");
  }

  $("save-config").addEventListener("click", () => {
    try { saveConfig(); } catch (error) { log(`Enregistrement impossible: ${errorText(error)}`, "error"); }
  });
  $("create-offer")?.addEventListener("click", () => void createOffer());
  $("start-camera").addEventListener("click", () => {
    void startCamera().catch((error) => {
      log(`Erreur caméra: ${errorText(error)}`, "error");
      $("camera-status").textContent = errorText(error);
    });
  });
  $("camera-device").addEventListener("change", () => {
    try {
      saveCameraConfig();
      if (cameraStream) void startCamera().catch((error) => {
        log(`Changement de caméra impossible: ${errorText(error)}`, "error");
        $("camera-status").textContent = errorText(error);
      });
    } catch (error) {
      log(`Mémorisation de la caméra impossible: ${errorText(error)}`, "error");
    }
  });
  $("camera-resolution").addEventListener("change", () => {
    try {
      saveCameraConfig();
      if (cameraStream) void startCamera().catch((error) => {
        log(`Changement de résolution impossible: ${errorText(error)}`, "error");
        $("camera-status").textContent = errorText(error);
      });
    } catch (error) {
      log(`Mémorisation de la résolution impossible: ${errorText(error)}`, "error");
    }
  });
  $("camera-zoom").addEventListener("change", () => {
    const track = cameraStream?.getVideoTracks()[0];
    if (!track) return;
    void track.applyConstraints({ advanced: [{ zoom: Number($("camera-zoom").value) }] }).then(() => {
      $("camera-zoom-status").textContent = `Zoom appliqué : ${$("camera-zoom").value}×.`;
    }).catch((error) => {
      log(`Réglage du zoom impossible: ${errorText(error)}`, "error");
      $("camera-zoom-status").textContent = `Zoom impossible : ${errorText(error)}`;
    });
  });
  $("refresh-cameras").addEventListener("click", () => {
    void refreshCameraDevices().then(() => log("Liste des caméras actualisée.")).catch((error) => {
      log(`Actualisation des caméras impossible: ${errorText(error)}`, "error");
    });
  });
  $("stop-camera").addEventListener("click", stopCamera);
  $("copy-base64").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText($("base64-data").value);
      log("Code Base64 copié.");
    } catch (error) {
      $("base64-data").focus();
      $("base64-data").select();
      log(`Copie automatique indisponible: ${errorText(error)}. Texte sélectionné manuellement.`, "warn");
    }
  });
  $("apply-base64").addEventListener("click", () => void importBase64().catch((error) => {
    setWorkflow(`Import impossible : ${errorText(error)}`);
    log(`Import Base64 impossible: ${errorText(error)}`, "error");
  }));
  $("copy-sdp").addEventListener("click", async () => {
    if (!localSdp) { log("Aucun SDP local à copier.", "warn"); return; }
    try { await navigator.clipboard.writeText(localSdp); log("SDP local copié."); }
    catch (error) { $("base64-data").value = localSdp; log(`Copie SDP impossible: ${errorText(error)}`, "error"); }
  });
  $("send-message").addEventListener("click", sendMessage);
  $("chat-input").addEventListener("keydown", (event) => { if (event.key === "Enter") sendMessage(); });
  $("test-cycle").addEventListener("click", () => void testCycle().catch((error) => log(`Test cycle QR échoué: ${errorText(error)}`, "error")));
  $("clear-log").addEventListener("click", () => { logEl.replaceChildren(); });
  window.addEventListener("beforeunload", stopCamera);

  loadConfig();
  loadCameraConfig();
  void refreshCameraDevices().catch((error) => log(`Liste des caméras indisponible: ${errorText(error)}`, "warn"));
  navigator.mediaDevices?.addEventListener?.("devicechange", () => {
    void refreshCameraDevices().catch((error) => log(`Actualisation des caméras impossible: ${errorText(error)}`, "error"));
  });
  drawQrPlaceholder();
  if (!("RTCPeerConnection" in window)) {
    setStatus("ice-status", "WebRTC indisponible", "error");
    log("RTCPeerConnection n’est pas disponible dans ce navigateur.", "error");
  } else {
    log(`Application prête (${role === "joiner" ? "rejoindre" : "créer"}). STUN par défaut: stun:stun.l.google.com:19302.`);
  }
})();
