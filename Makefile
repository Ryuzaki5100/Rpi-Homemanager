COMPOSE := docker compose -f $(HOME)/.config/immich/docker-compose.yml
IMMICH_DIR := $(HOME)/.config/immich
BACKUP_DIR := $(HOME)/immich/backups

# --- Platform selection -----------------------------------------------------
# DG is a "shell runner": `sg docker -c` on Linux (group access), `sh -c` on
# macOS (Docker Desktop has no docker group). DAEMON_* start/stop the engine.
UNAME := $(shell uname -s)

ifeq ($(UNAME),Darwin)
DG := sh -c
DAEMON_START := open -a Docker
DAEMON_STOP := osascript -e 'quit app "Docker"'
IP_CMD := ipconfig getifaddr en0
else
DG := sg docker -c
DAEMON_START := sudo systemctl start docker
DAEMON_STOP := sudo systemctl stop docker
IP_CMD := hostname -I | awk '{print $$1}'
endif

.PHONY: nixfox-dev nixfox-test nixfox-dev-stop help require-linux require-darwin mac-server mac-server-status ipad-display-setup ipad-display-on ipad-display-off ipad-display-toggle ipad-display-status claude-remote-setup claude-remote-on claude-remote-off claude-remote-toggle claude-remote-status tailscale pi-subnet-router rpi-usb-gadget rpi-usb-gadget-legacy rpi-usb-gadget-status rpi-usb-gadget-verify rpi-usb-gadget-dry-run rpi-usb-gadget-diagnose rpi-usb-gadget-restore wifitui-sudo immich-setup immich-teardown immich-start immich-stop immich-shutdown immich-restart immich-pull immich-update immich-logs immich-logs-server immich-logs-ml immich-logs-postgres immich-logs-redis immich-status immich-exec immich-db-shell immich-sync immich-backup immich-restore immich-clean immich-prune immich-ip immich-check-hdd immich-hdd-mount immich-hdd-unmount immich-hdd-status immich-link-library immich-hdd-undo immich-ssd-undo immich-hdd-backup immich-ssd-backup

# Fail fast on targets that only make sense on Linux (HDD/Samba/backups).
require-linux:
	@[ "$(UNAME)" = "Linux" ] || { echo "This target is Linux-only (no macOS equivalent: no /mnt/hdd, no Samba server)."; exit 1; }

# --- Raspberry Pi USB gadget (one command on a fresh install) ---
rpi-usb-gadget: require-linux
	sudo bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh

rpi-usb-gadget-legacy: require-linux
	sudo bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh --legacy

rpi-usb-gadget-status: require-linux
	bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh --status

rpi-usb-gadget-verify: require-linux
	bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh --verify

rpi-usb-gadget-diagnose: require-linux
	bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh --diagnose

rpi-usb-gadget-dry-run: require-linux
	bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh --dry-run

rpi-usb-gadget-restore: require-linux
	sudo bash $(HOME)/dotfiles/scripts/setup-rpi-usb-gadget.sh --restore

# wifitui lives in the Nix profile; install a /usr/local/bin wrapper so both
# `wifitui` and `sudo wifitui` resolve, plus a netdev polkit rule for SSH use.
wifitui-sudo: require-linux
	sudo bash $(HOME)/dotfiles/scripts/setup-wifitui-sudo.sh

require-darwin:
	@[ "$(UNAME)" = "Darwin" ] || { echo "This target is macOS-only."; exit 1; }

# --- Headless Mac home server (power, fixed IP, SSH only, Tailscale daemon) ---
mac-server: require-darwin
	bash $(HOME)/dotfiles/scripts/setup-mac-server.sh

mac-server-status: require-darwin
	bash $(HOME)/dotfiles/scripts/setup-mac-server.sh --status

# --- iPad as the screen of a headless Mac (modules/darwin/ipad-display.nix) ---
# setup installs it; on/off/toggle decide whether it is active (kept over restarts).
ipad-display-setup: require-darwin
	home-manager switch --impure --flake $(HOME)/dotfiles#$(shell whoami)
	@echo "Installed. Turn it on with: make ipad-display-on"

ipad-display-on ipad-display-off ipad-display-toggle ipad-display-status: ipad-display-%: require-darwin
	@$(HOME)/.nix-profile/bin/ipad-display $*

# --- Claude Code session reachable from the phone (modules/darwin/claude-remote.nix) ---
claude-remote-setup: require-darwin
	home-manager switch --impure --flake $(HOME)/dotfiles#$(shell whoami)
	@$(HOME)/.nix-profile/bin/claude-remote setup

claude-remote-on claude-remote-off claude-remote-toggle claude-remote-status: claude-remote-%: require-darwin
	@$(HOME)/.nix-profile/bin/claude-remote $*

# --- Tailscale (systemd on Linux, launchd system daemon on macOS) ---
tailscale:
	bash $(HOME)/dotfiles/scripts/setup-tailscale.sh

# Pi: also advertise its own LAN (auto-detected) so a FileVault Mac can be
# SSH-unlocked from anywhere on the tailnet.
pi-subnet-router: require-linux
	bash $(HOME)/dotfiles/scripts/setup-tailscale.sh --subnet-router

# --- NIXFOX dev loop (separate profile/instance; never touches ~/.config/firefox) ---
nixfox-dev:
	bash scripts/nixfox-dev.sh dev

nixfox-dev-stop:
	bash scripts/nixfox-dev.sh stop

nixfox-test:
	bash scripts/nixfox-dev.sh test

help:
	@echo "Usage: make immich-<target>"
	@echo ""
	@echo "NIXFOX:"
	@echo "  nixfox-dev              - Build from working tree, relaunch a separate dev Firefox (cache profile)"
	@echo "  nixfox-dev-stop         - Stop the dev Firefox started by nixfox-dev"
	@echo "  nixfox-test             - Headless selenium smoke tests in firefox/tests"
	@echo ""
	@echo "Home server:"
	@echo "  mac-server              - macOS: stays off after outage, no sleep, fixed IP, SSH only, Tailscale daemon"
	@echo "  mac-server-status       - macOS: report those settings (changes nothing)"
	@echo "  ipad-display-setup      - macOS: install the iPad-as-screen setup (Home Manager switch)"
	@echo "  ipad-display-on/-off    - macOS: turn it on or off (also -toggle, -status)"
	@echo "  claude-remote-setup     - macOS: install Claude Remote Control at login + hotspot fallback"
	@echo "  claude-remote-on/-off   - macOS: Claude Remote Control at login (also -toggle, -status)"
	@echo "  tailscale               - Install/connect Tailscale (systemd / launchd daemon)"
	@echo "  pi-subnet-router        - Linux: Tailscale + advertise this LAN (auto-detected)"
	@echo ""
	@echo "Setup:"
	@echo "  immich-setup            - First-time setup (start daemon, create dirs, pull, start Immich)"
	@echo "  immich-teardown         - Stop and remove all containers and volumes"
	@echo "  immich-link-library     - Create symlink ~/immich/library -> /mnt/hdd/immich/library"
	@echo ""
	@echo "Lifecycle:"
	@echo "  immich-start            - Start Docker daemon + Immich containers (auto-mounts /mnt/hdd)"
	@echo "  immich-stop             - Stop Immich containers (daemon stays running)"
	@echo "  immich-shutdown         - Stop containers AND Docker daemon (full power-off)"
	@echo "  immich-restart          - Restart Immich containers"
	@echo "  immich-pull             - Pull latest images"
	@echo "  immich-update           - Pull latest images and restart"
	@echo ""
	@echo "Debug:"
	@echo "  immich-logs             - Tail container logs"
	@echo "  immich-logs-server      - Tail logs for the Immich server"
	@echo "  immich-logs-ml          - Tail logs for machine learning"
	@echo "  immich-logs-postgres    - Tail logs for PostgreSQL"
	@echo "  immich-logs-redis       - Tail logs for Redis"
	@echo "  immich-status           - Show container status"
	@echo "  immich-exec             - Open a shell in the Immich server container"
	@echo "  immich-db-shell         - Open a psql shell in the database"
	@echo ""
	@echo "HDD:"
	@echo "  immich-hdd-mount        - Mount /mnt/hdd rw (moves auto-mounted drives, recovers stale/RO mounts)"
	@echo "  immich-hdd-unmount      - Safely unmount /mnt/hdd"
	@echo "  immich-hdd-status       - Show mount status and disk info"
	@echo ""
	@echo "Sync & Backup:"
	@echo "  immich-sync DEST=DIR    - Sync all albums to DIR (organized by album name)"
	@echo "  immich-backup           - Dump the database to ~/immich/backups/"
	@echo "  immich-restore          - Restore the database from the latest backup"
	@echo ""
	@echo "Samba Shares (undo & backup):"
	@echo "  immich-hdd-undo         - Restore all files deleted from the HDD Samba share recycle bin"
	@echo "  immich-ssd-undo         - Restore all files deleted from the SSD Samba share recycle bin"
	@echo "  immich-hdd-backup       - Rotating snapshot backup of /mnt/hdd -> /mnt/ssd/backups/hdd"
	@echo "  immich-ssd-backup       - Rotating snapshot backup of /mnt/ssd -> /mnt/hdd/backups/ssd"
	@echo ""
	@echo "Raspberry Pi USB gadget:"
	@echo "  rpi-usb-gadget          - One-command USB-C ethernet gadget (iPad/laptop; rpi-usb-gadget package)"
	@echo "  rpi-usb-gadget-legacy   - Force the old manual g_ether setup"
	@echo "  rpi-usb-gadget-status   - Show gadget interface, profile and UDC state"
	@echo "  rpi-usb-gadget-verify   - Post-reboot health check (UDC, usb0, PSU_MAX_CURRENT, throttling)"
	@echo "  rpi-usb-gadget-diagnose - Full debugging dump (config, modules, usb0, dmesg, failed units)"
	@echo "  rpi-usb-gadget-dry-run  - Show every file/profile/unit the setup would change"
	@echo "  rpi-usb-gadget-restore  - Undo the gadget setup and restore boot files from backup"
	@echo "  wifitui-sudo            - wifitui wrapper + netdev polkit rule (works over SSH and with sudo)"
	@echo ""
	@echo "Maintenance:"
	@echo "  immich-clean            - Remove stopped containers and dangling images"
	@echo "  immich-prune            - Remove all unused Docker data (images, networks, volumes)"
	@echo ""
	@echo "  immich-ip               - Print the Immich access URL"

# --- Helpers ---

immich-check-hdd: require-linux
	@mountpoint -q /mnt/hdd || { echo "ERROR: /mnt/hdd is not mounted. Insert the HDD and run: sudo mount /mnt/hdd"; exit 1; }

HDD_UUID := 7B6D-F242

immich-hdd-mount: require-linux
	@CUR=$$(lsblk -o UUID,NAME -rn /dev/sd* 2>/dev/null | awk -v u="$(HDD_UUID)" '$$1==u{print "/dev/"$$2}' | head -1); \
	if [ -z "$$CUR" ]; then \
		echo "ERROR: HDD (UUID $(HDD_UUID)) not detected on USB. Check the cable/power and reconnect it."; \
		echo "  Diagnostics: sudo dmesg | grep -i usb"; \
		exit 1; \
	fi; \
	MP=$$(lsblk -no MOUNTPOINT "$$CUR" 2>/dev/null | head -1); \
	SRC=$$(findmnt -no SOURCE /mnt/hdd 2>/dev/null || true); \
	if [ -n "$$MP" ] && [ "$$MP" != "/mnt/hdd" ]; then \
		echo "==> Drive mounted at $$MP; moving to /mnt/hdd..."; \
		sudo umount "$$MP" 2>/dev/null || sudo umount -l "$$MP" 2>/dev/null || true; \
	fi; \
	if [ -n "$$SRC" ] && [ "$$SRC" != "$$CUR" ]; then \
		echo "==> Stale mount at /mnt/hdd ($$SRC); clearing..."; \
		sudo umount /mnt/hdd 2>/dev/null || sudo umount -l /mnt/hdd 2>/dev/null || true; \
	fi; \
	OPTS=$$(findmnt -no OPTIONS /mnt/hdd 2>/dev/null || true); \
	if echo "$$OPTS" | grep -qE '(^|,)ro(,|$$)'; then \
		echo "==> /mnt/hdd is read-only; remounting rw in place..."; \
		sudo mount -o remount,rw /mnt/hdd || { echo "ERROR: could not remount /mnt/hdd rw"; exit 1; }; \
	elif [ -n "$$OPTS" ]; then \
		echo "==> /mnt/hdd already mounted rw"; \
	else \
		sudo mount /mnt/hdd || { echo "ERROR: could not mount /mnt/hdd (see: sudo dmesg | tail -20)"; exit 1; }; \
	fi; \
	OPTS=$$(findmnt -no OPTIONS /mnt/hdd 2>/dev/null || true); \
	if echo "$$OPTS" | grep -qE '(^|,)ro(,|$$)'; then \
		echo "ERROR: /mnt/hdd ended up read-only (drive likely has I/O errors)."; \
		echo "  Check: sudo dmesg | grep -i -E 'usb|sda|exfat'"; \
		exit 1; \
	fi; \
	echo "==> /mnt/hdd mounted rw"

immich-hdd-unmount: require-linux
	@if mountpoint -q /mnt/hdd; then \
		sudo umount /mnt/hdd; \
		echo "==> /mnt/hdd unmounted"; \
	else \
		echo "/mnt/hdd is not mounted"; \
	fi

immich-hdd-status: require-linux
	@if mountpoint -q /mnt/hdd; then \
		echo "==> /mnt/hdd: MOUNTED"; \
	else \
		echo "==> /mnt/hdd: NOT mounted"; \
	fi
	@lsblk -o NAME,SIZE,FSTYPE,LABEL,UUID,MOUNTPOINT /dev/sd* 2>/dev/null || echo "No USB block devices detected"

# --- Samba Shares (recycle-bin undo + rotating backup) ---

immich-hdd-undo: require-linux
	@mountpoint -q /mnt/hdd || { echo "ERROR: /mnt/hdd is not mounted"; exit 1; }
	bash $(HOME)/dotfiles/scripts/samba-recycle-restore.sh /mnt/hdd

immich-ssd-undo: require-linux
	@mountpoint -q /mnt/ssd || { echo "ERROR: /mnt/ssd is not mounted"; exit 1; }
	bash $(HOME)/dotfiles/scripts/samba-recycle-restore.sh /mnt/ssd

immich-hdd-backup: require-linux
	@mountpoint -q /mnt/hdd || { echo "ERROR: /mnt/hdd is not mounted"; exit 1; }
	@mountpoint -q /mnt/ssd || { echo "ERROR: /mnt/ssd is not mounted (backup target)"; exit 1; }
	bash $(HOME)/dotfiles/scripts/backup-drive.sh /mnt/hdd /mnt/ssd/backups/hdd

immich-ssd-backup: require-linux
	@mountpoint -q /mnt/ssd || { echo "ERROR: /mnt/ssd is not mounted"; exit 1; }
	@mountpoint -q /mnt/hdd || { echo "ERROR: /mnt/hdd is not mounted (backup target)"; exit 1; }
	bash $(HOME)/dotfiles/scripts/backup-drive.sh /mnt/ssd /mnt/hdd/backups/ssd

immich-link-library: require-linux
	@if [ -L ~/immich/library ]; then \
		echo "==> Symlink already exists: ~/immich/library -> $$(readlink ~/immich/library)"; \
	elif [ -d ~/immich/library ]; then \
		echo "ERROR: ~/immich/library is a directory (old data?). Remove it first:"; \
		echo "  rm -rf ~/immich/library"; \
		exit 1; \
	else \
		ln -s /mnt/hdd/immich/library ~/immich/library; \
		echo "==> Created symlink: ~/immich/library -> /mnt/hdd/immich/library"; \
	fi

# --- Setup ---

immich-setup: immich-hdd-mount immich-link-library
	@echo "==> Starting Docker daemon..."
	@$(DAEMON_START)
	@echo "==> Creating Immich directories..."
	@mkdir -p $(HOME)/immich/postgres $(BACKUP_DIR)
	@echo "==> Pulling latest images..."
	@$(DG) "$(COMPOSE) pull"
	@echo "==> Starting Immich..."
	@$(DG) "$(COMPOSE) up -d"
	@echo ""
	@echo "==> Immich is running at: http://$$($(IP_CMD)):2283"

immich-teardown:
	@echo "==> Stopping and removing containers + volumes..."
	@$(DG) "$(COMPOSE) down -v"

# --- Lifecycle ---

immich-start: immich-hdd-mount
	@$(DAEMON_START)
	@$(DG) "$(COMPOSE) up -d"

immich-stop:
	$(DG) "$(COMPOSE) down"

immich-shutdown: immich-stop
	@$(DAEMON_STOP)
	@echo "==> Docker daemon stopped"

immich-restart:
	$(DG) "$(COMPOSE) restart"

immich-pull:
	$(DG) "$(COMPOSE) pull"

immich-update: immich-pull immich-restart

# --- Debug ---

immich-logs:
	$(DG) "$(COMPOSE) logs -f"

immich-logs-server:
	$(DG) "$(COMPOSE) logs -f immich_server"

immich-logs-ml:
	$(DG) "$(COMPOSE) logs -f immich_machine_learning"

immich-logs-postgres:
	$(DG) "$(COMPOSE) logs -f immich_postgres"

immich-logs-redis:
	$(DG) "$(COMPOSE) logs -f immich_redis"

immich-status:
	$(DG) "$(COMPOSE) ps"

immich-exec:
	$(DG) "$(COMPOSE) exec immich_server bash"

immich-db-shell:
	$(DG) "$(COMPOSE) exec immich_postgres psql -U postgres -d immich"

# --- Sync & Backup ---

immich-sync: immich-hdd-mount
	bash $(HOME)/dotfiles/scripts/sync-to-ssd.sh "$(DEST)"

immich-backup:
	@mkdir -p $(BACKUP_DIR)
	@echo "==> Dumping database..."
	@$(DG) "$(COMPOSE) exec -T immich_postgres pg_dump -U postgres immich" | gzip > $(BACKUP_DIR)/immich-$(shell date +%Y%m%d-%H%M%S).sql.gz
	@echo "==> Backup saved to $(BACKUP_DIR)/"
	@ls -lh $(BACKUP_DIR)/immich-$(shell date +%Y%m%d)*

immich-restore:
	@LATEST=$$(ls -t $(BACKUP_DIR)/immich-*.sql.gz 2>/dev/null | head -1); \
	if [ -z "$$LATEST" ]; then echo "No backup found in $(BACKUP_DIR)/"; exit 1; fi; \
	echo "==> Restoring from $$LATEST..."; \
	gunzip -c "$$LATEST" | $(DG) "$(COMPOSE) exec -T immich_postgres psql -U postgres immich"; \
	echo "==> Restore complete"

# --- Maintenance ---

immich-clean:
	@$(DG) "$(COMPOSE) down --remove-orphans" 2>/dev/null || true
	@$(DG) "docker image prune -f"

immich-prune:
	@$(DG) "docker system prune -a --volumes -f"

immich-ip:
	@echo "http://$$($(IP_CMD)):2283"

# --- OpenClaw ---------------------------------------------------------------

.PHONY: openclaw-setup openclaw-service openclaw-status openclaw-telegram openclaw-sync openclaw-logs

openclaw-setup:
	./scripts/openclaw-setup.sh

openclaw-service:
	./scripts/openclaw-service.sh $(ACTION)

openclaw-status:
	./scripts/openclaw-status.sh

openclaw-telegram:
	./scripts/openclaw-telegram.sh $(ARGS)

openclaw-sync:
	python3 scripts/openclaw-automations-sync.py $$(systemctl --user cat openclaw-automations-sync.service | grep -o '/nix/store/[^ ]*openclaw-automations.json')

openclaw-logs:
	./scripts/openclaw-service.sh logs
