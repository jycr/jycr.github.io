(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const logEl = $("log-container");
  const role = document.body.dataset.role || "initiator";
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const MAGIC = [0x57, 0x52, 0x54, 0x43];
  const FRAME_HEADER_SIZE = 22;
  const FRAME_PAYLOAD_SIZE = 520;
  const MAX_FRAMES = 65535;
  let pc = null;
  let channel = null;
  let localSdp = "";
  let qrFrames = [];
  let currentFrame = 0;
  let cameraStream = null;
  let scanTimer = 0;
  let scanTicks = 0;
  let scanAttempts = 0;
  let lastScanLog = 0;
  let lastFrameKey = "";
  const assemblies = new Map();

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

  function writeU16(view, offset, value) { view.setUint16(offset, value, false); }
  function writeU32(view, offset, value) { view.setUint32(offset, value, false); }

  function packBinaryQrFrames(binary, type = 0) {
    if (!(binary instanceof Uint8Array)) throw new TypeError("packBinaryQrFrames attend un Uint8Array.");
    const count = Math.max(1, Math.ceil(binary.length / FRAME_PAYLOAD_SIZE));
    if (count > MAX_FRAMES) throw new Error("Le SDP compressé nécessite trop de trames QR.");
    const sidBytes = crypto.getRandomValues(new Uint8Array(4));
    const sid = Array.from(sidBytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const checksum = crc32(binary);
    const frames = [];
    for (let index = 0; index < count; index++) {
      const start = index * FRAME_PAYLOAD_SIZE;
      const payload = binary.subarray(start, Math.min(binary.length, start + FRAME_PAYLOAD_SIZE));
      const frame = new Uint8Array(FRAME_HEADER_SIZE + payload.length);
      frame.set(MAGIC, 0);
      frame[4] = 1;
      frame[5] = type === 1 ? 1 : 0;
      frame.set(sidBytes, 6);
      const view = new DataView(frame.buffer);
      writeU16(view, 10, index);
      writeU16(view, 12, count);
      writeU32(view, 14, binary.length);
      writeU32(view, 18, checksum);
      frame.set(payload, FRAME_HEADER_SIZE);
      frames.push(frame);
    }
    log(`Trames QR préparées: sid=${sid}, ${frames.length} fragment(s), ${binary.length} octets binaires.`);
    return frames;
  }

  function bytesToHex(bytes, limit = 22) {
    return Array.from(bytes.subarray(0, limit), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
  }

  function unpackBinaryQrFrames(frame) {
    if (!(frame instanceof Uint8Array)) throw new TypeError("Trame QR non binaire.");
    log(`Détection brute: ${frame.length} octets; en-tête hex=${bytesToHex(frame)}.`);
    if (frame.length < FRAME_HEADER_SIZE) {
      log(`Rejet d’en-tête: longueur ${frame.length} < ${FRAME_HEADER_SIZE}.`, "warn");
      return null;
    }
    if (!MAGIC.every((byte, index) => frame[index] === byte) || frame[4] !== 1 || frame[5] > 1) {
      log(`Rejet d’en-tête: magic/version/type invalides (${bytesToHex(frame, 6)}).`, "warn");
      return null;
    }
    const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
    const sid = bytesToHex(frame.subarray(6, 10), 4).replaceAll(" ", "");
    const index = view.getUint16(10, false);
    const count = view.getUint16(12, false);
    const total = view.getUint32(14, false);
    const checksum = view.getUint32(18, false);
    const type = frame[5];
    if (!count || index >= count || total > 20_000_000 || frame.length === FRAME_HEADER_SIZE) {
      log(`Rejet d’en-tête: index=${index}, count=${count}, total=${total}, payload vide=${frame.length === FRAME_HEADER_SIZE}.`, "warn");
      return null;
    }
    let assembly = assemblies.get(sid);
    if (!assembly) {
      assembly = { count, total, checksum, type, parts: new Map() };
      assemblies.set(sid, assembly);
      log(`Progression fragments sid=${sid}: 0/${count} reçus.`);
    }
    if (assembly.count !== count || assembly.total !== total || assembly.checksum !== checksum || assembly.type !== type) {
      log(`Rejet fragment sid=${sid}: métadonnées incompatibles.`, "warn");
      return null;
    }
    if (!assembly.parts.has(index)) assembly.parts.set(index, frame.slice(FRAME_HEADER_SIZE));
    const received = assembly.parts.size;
    log(`Progression fragments sid=${sid}: ${received}/${count} reçus.`);
    if (received !== count) return { progress: received, count, sid };
    const chunks = [];
    let length = 0;
    for (let i = 0; i < count; i++) {
      const part = assembly.parts.get(i);
      if (!part) return { progress: received, count, sid };
      chunks.push(part);
      length += part.length;
    }
    const binary = new Uint8Array(length);
    let offset = 0;
    for (const part of chunks) { binary.set(part, offset); offset += part.length; }
    assemblies.delete(sid);
    if (binary.length !== total || crc32(binary) !== checksum) {
      log(`Erreur de décodage sid=${sid}: longueur ou CRC invalide.`, "error");
      return null;
    }
    log(`Réassemblage sid=${sid} valide (${binary.length} octets, type=${type ? "réponse" : "offre"}).`);
    return { binary, type, sid };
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

  function renderQr(frame) {
    if (typeof qrcode !== "function") throw new Error("La bibliothèque qrcode-generator n’a pas été chargée.");
    qrcode.stringToBytes = (text) => Array.from(text, (character) => character.charCodeAt(0) & 0xff);
    const qr = qrcode(0, "M");
    let binaryString = "";
    for (let offset = 0; offset < frame.length; offset += 0x8000) {
      binaryString += String.fromCharCode(...frame.subarray(offset, Math.min(frame.length, offset + 0x8000)));
    }
    qr.addData(binaryString, "Byte");
    qr.make();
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
    $("frame-label").textContent = `QR ${currentFrame + 1}/${qrFrames.length}`;
    $("prev-frame").disabled = currentFrame <= 0;
    $("next-frame").disabled = currentFrame >= qrFrames.length - 1;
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

  function showFrames(frames, binary, type) {
    qrFrames = frames;
    currentFrame = 0;
    if (!frames.length) throw new Error("Aucune trame QR générée.");
    renderQr(frames[0]);
    $("base64-data").value = `WRTC1:${type ? "A" : "O"}:${binaryToBase64(binary)}`;
    log(`QR affiché: ${frames.length} trame(s), premier QR ${frames[0].length} octets.`);
  }

  async function prepareLocalDescription(description, type) {
    const filtered = filterSdpCandidates(description.sdp, readConfig(), type ? "Réponse" : "Offre");
    const stripped = stripSdpForQr(filtered);
    localSdp = stripped;
    const binary = await compressSdpToBinary(stripped);
    const frames = packBinaryQrFrames(binary, type);
    showFrames(frames, binary, type);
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
    const result = unpackBinaryQrFrames(frame);
    if (!result) return;
    if (result.progress !== undefined) {
      const key = `${result.sid}:${result.progress}/${result.count}`;
      if (key !== lastFrameKey) {
        lastFrameKey = key;
        $("camera-status").textContent = `Réception ${result.progress}/${result.count} fragment(s), sid=${result.sid}.`;
      }
      return;
    }
    lastFrameKey = "";
    $("camera-status").textContent = `Trames reçues (${result.sid}); décodage…`;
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
    log("Résolution caméra demandée (vidéo arrière si disponible).");
    cameraStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" } } });
    log(`Résolution caméra obtenue: ${cameraStream.getVideoTracks().map((track) => track.getSettings()).map((settings) => `${settings.width || "?"}x${settings.height || "?"}`).join(", ")}.`);
    $("camera-video").srcObject = cameraStream;
    await $("camera-video").play();
    $("start-camera").disabled = true;
    $("stop-camera").disabled = false;
    $("camera-status").textContent = "Caméra active; analyse limitée à un essai toutes les 240 ms.";
    scanTicks = 0;
    scanAttempts = 0;
    scanLoop();
  }

  function stopCamera() {
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = 0;
    if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    $("camera-video").srcObject = null;
    $("start-camera").disabled = false;
    $("stop-camera").disabled = true;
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
    const frames = packBinaryQrFrames(compressed, 0);
    const reconstructed = new Map();
    let complete = null;
    for (const frame of [...frames].reverse()) {
      const result = unpackBinaryQrFrames(frame);
      if (result?.binary) complete = result.binary;
      if (result?.progress !== undefined) reconstructed.set(result.sid, result.progress);
    }
    if (!complete) throw new Error("Les fragments QR n’ont pas pu être reconstitués.");
    const restoredSdp = await decompressSdp(complete);
    const valid = /^v=0\r?\n/.test(restoredSdp) &&
      /m=application\b/.test(restoredSdp) &&
      /a=ice-ufrag:/.test(restoredSdp) &&
      /a=ice-pwd:/.test(restoredSdp) &&
      !/unrelated:strip-me/.test(restoredSdp) &&
      /typ relay/.test(restoredSdp);
    const ratio = originalBytes ? (compressed.length / originalBytes * 100).toFixed(1) : "0.0";
    log(`Test cycle QR: avant=${originalBytes} octets; SDP élagué=${strippedBytes}; compressé=${compressed.length}; ratio=${ratio}%; trames=${frames.length}; SDP reconstruit=${valid ? "VALIDE" : "INVALIDE"}.`, valid ? "info" : "error");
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
  $("stop-camera").addEventListener("click", stopCamera);
  $("prev-frame").addEventListener("click", () => { if (currentFrame > 0) renderQr(qrFrames[--currentFrame]); });
  $("next-frame").addEventListener("click", () => { if (currentFrame + 1 < qrFrames.length) renderQr(qrFrames[++currentFrame]); });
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
  drawQrPlaceholder();
  if (!("RTCPeerConnection" in window)) {
    setStatus("ice-status", "WebRTC indisponible", "error");
    log("RTCPeerConnection n’est pas disponible dans ce navigateur.", "error");
  } else {
    log(`Application prête (${role === "joiner" ? "rejoindre" : "créer"}). STUN par défaut: stun:stun.l.google.com:19302.`);
  }
})();
