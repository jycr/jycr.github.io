#!/bin/bash

set -u

echo "=== macOS ==="
sw_vers 2>&1
printf 'Architecture: '
uname -m

read_app_version() {
    app_path=$1
    app_name=$2
    info_plist="$app_path/Contents/Info.plist"
    if [ -f "$info_plist" ]; then
        version=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$info_plist" 2>/dev/null || echo "inconnue")
        printf '%s: %s\n' "$app_name" "$version"
    fi
}

echo
echo "=== Navigateurs installes ==="
read_app_version "/Applications/Google Chrome.app" "Google Chrome"
read_app_version "$HOME/Applications/Google Chrome.app" "Google Chrome (profil utilisateur)"
read_app_version "/Applications/Google Chrome Beta.app" "Google Chrome Beta"
read_app_version "/Applications/Chromium.app" "Chromium"
read_app_version "/Applications/Firefox.app" "Firefox"
read_app_version "$HOME/Applications/Firefox.app" "Firefox (profil utilisateur)"
read_app_version "/Applications/Safari.app" "Safari"
read_app_version "/System/Applications/Safari.app" "Safari"

echo
echo "=== Pare-feu applicatif macOS ==="
firewall="/usr/libexec/ApplicationFirewall/socketfilterfw"
if [ -x "$firewall" ]; then
    "$firewall" --getglobalstate 2>&1
    "$firewall" --getblockall 2>&1
    "$firewall" --getstealthmode 2>&1
else
    echo "Utilitaire du pare-feu indisponible"
fi

echo
echo "=== DNS ==="
for host in 0.peerjs.com stun.l.google.com global.stun.twilio.com; do
    if dscacheutil -q host -a name "$host" 2>/dev/null | grep -q '^name:'; then
        printf '%s: resolution OK (adresse masquee)\n' "$host"
    else
        printf '%s: resolution ECHEC\n' "$host"
    fi
done

echo
echo "=== HTTPS PeerJS (port 443) ==="
if command -v curl >/dev/null 2>&1; then
    curl --silent --show-error --connect-timeout 5 --max-time 10 \
        --output /dev/null \
        --write-out 'HTTP=%{http_code} TLS=%{time_appconnect}s\n' \
        https://0.peerjs.com/ || echo "Connexion HTTPS PeerJS impossible"
else
    echo "curl indisponible"
fi

echo
echo "=== STUN UDP (test systeme, adresses masquees) ==="
if command -v python3 >/dev/null 2>&1; then
    python3 - <<'PY'
import os
import socket
import struct

servers = [
    ("stun.l.google.com", 19302),
    ("global.stun.twilio.com", 3478),
]
magic_cookie = 0x2112A442

for host, port in servers:
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.settimeout(3)
    transaction_id = os.urandom(12)
    request = struct.pack("!HHI12s", 0x0001, 0, magic_cookie, transaction_id)
    try:
        address = socket.getaddrinfo(host, port, socket.AF_INET, socket.SOCK_DGRAM)[0][4]
        sock.sendto(request, address)
        response, _ = sock.recvfrom(2048)
        valid = (
            len(response) >= 20
            and struct.unpack_from("!H", response, 0)[0] == 0x0101
            and struct.unpack_from("!I", response, 4)[0] == magic_cookie
            and response[8:20] == transaction_id
        )
        print(f"{host}:{port}: {'reponse STUN OK' if valid else 'reponse invalide'} (IP masquee)")
    except socket.timeout:
        print(f"{host}:{port}: timeout, aucune reponse UDP")
    except Exception as error:
        print(f"{host}:{port}: erreur {type(error).__name__}")
    finally:
        sock.close()
PY
else
    echo "python3 indisponible, test STUN ignore"
fi

echo
echo "=== Permission reseau local ==="
echo "A verifier manuellement : Reglages Systeme > Confidentialite et securite > Reseau local."
echo "La permission TCC n'est pas lue par ce script."
echo "Aucun sudo n'est necessaire. Les adresses IP ne sont pas affichees."
