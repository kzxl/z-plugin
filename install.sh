#!/usr/bin/env bash
# Universal Installer & Linker for z-plugin Monorepo (Linux / macOS)
# Defaults to Antigravity core plugins; pass --target zcode|all and --with-extensions to opt in.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGINS_DIR="$REPO_ROOT/plugins"
EXTENSIONS_DIR="$REPO_ROOT/extensions"

PLUGIN_TARGET="all"
PRESET=""
MODE="install" # install | uninstall | dev
TARGET_IDE="antigravity" # antigravity | zcode | all
INCLUDE_EXTENSIONS=false

POSITIONAL=()
while [ "$#" -gt 0 ]; do
  case "$1" in
    --target)
      TARGET_IDE="${2:-antigravity}"
      shift 2
      ;;
    --preset)
      PRESET="${2:-}"
      shift 2
      ;;
    --preset=*)
      PRESET="${1#--preset=}"
      shift
      ;;
    --with-extensions)
      INCLUDE_EXTENSIONS=true
      shift
      ;;
    *)
      POSITIONAL+=("$1")
      shift
      ;;
  esac
done

if [ "${#POSITIONAL[@]}" -ge 1 ]; then PLUGIN_TARGET="${POSITIONAL[0]}"; fi
if [ "${#POSITIONAL[@]}" -ge 2 ]; then MODE="${POSITIONAL[1]}"; fi

SELECTED_PLUGINS=()
if [ -n "$PRESET" ] || [ "$PLUGIN_TARGET" != "all" ]; then
  SELECTED_RAW="$(node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const [pluginsDir, preset, pluginTarget] = process.argv.slice(1);
    const available = fs.readdirSync(pluginsDir).filter((d) => fs.statSync(path.join(pluginsDir, d)).isDirectory());
    const presetMap = {
      core: ["z-token", "z-brain"],
      quality: ["z-token", "z-brain", "z-mind", "z-gate", "z-probe", "z-skill"],
      ui: ["z-token", "z-brain", "z-craft"],
      desktop: ["z-vision"],
      crew: ["z-token", "z-brain", "z-crew", "z-skill"],
      full: available,
      all: available,
    };
    const out = new Set();
    if (preset) {
      const key = preset.trim().toLowerCase();
      if (!presetMap[key]) {
        console.error(`Unknown preset "${preset}". Valid presets: ${Object.keys(presetMap).join(", ")}`);
        process.exit(1);
      }
      for (const p of presetMap[key]) if (available.includes(p)) out.add(p);
    }
    if (pluginTarget && pluginTarget.trim().toLowerCase() !== "all") {
      for (const raw of pluginTarget.split(",")) {
        const t = raw.trim().toLowerCase();
        if (!t) continue;
        const cand = available.includes(t) ? t : (t.startsWith("z-") ? t : `z-${t}`);
        if (!available.includes(cand)) {
          console.error(`Plugin "${raw}" not found. Available plugins: ${available.join(", ")}`);
          process.exit(1);
        }
        out.add(cand);
      }
    }
    for (const p of out) console.log(p);
  ' "$PLUGINS_DIR" "$PRESET" "$PLUGIN_TARGET")"
  while IFS= read -r sel_line; do
    [ -n "$sel_line" ] && SELECTED_PLUGINS+=("$sel_line")
  done <<< "$SELECTED_RAW"
fi

echo "=== AEOS z-plugin Monorepo Linker (Unix/macOS) ==="
echo "Repo root: $REPO_ROOT | Mode: $MODE | Target: $TARGET_IDE | Preset: ${PRESET:-none} | Plugins: $PLUGIN_TARGET | Extensions: $INCLUDE_EXTENSIONS"

IDE_NAMES=()
IDE_CONFIGS=()
EXTENSION_TARGETS=()

if [ "$TARGET_IDE" = "antigravity" ] || [ "$TARGET_IDE" = "all" ]; then
  IDE_NAMES+=("Antigravity")
  IDE_CONFIGS+=("$HOME/.gemini/config/plugins")
  EXTENSION_TARGETS+=("$HOME/.gemini/config/extensions")
fi
if [ "$TARGET_IDE" = "zcode" ] || [ "$TARGET_IDE" = "all" ]; then
  IDE_NAMES+=("ZCode")
  IDE_CONFIGS+=("$HOME/.zcode/plugins")
  EXTENSION_TARGETS+=("$HOME/.zcode/extensions")
fi

sync_dir_preserve_data() {
  local src="$1"
  local dst="$2"
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const [src, dst] = process.argv.slice(1);
    const skip = new Set([".git", "node_modules", "data"]);
    function rmStale(curSrc, curDst) {
      if (!fs.existsSync(curDst)) return;
      for (const ent of fs.readdirSync(curDst, { withFileTypes: true })) {
        if (skip.has(ent.name)) continue;
        const s = path.join(curSrc, ent.name);
        const d = path.join(curDst, ent.name);
        if (!fs.existsSync(s)) {
          fs.rmSync(d, { recursive: true, force: true });
        } else if (ent.isDirectory()) {
          rmStale(s, d);
        }
      }
    }
    function copyTree(curSrc, curDst) {
      fs.mkdirSync(curDst, { recursive: true });
      for (const ent of fs.readdirSync(curSrc, { withFileTypes: true })) {
        if (skip.has(ent.name) || ent.name.includes(".sqlite")) continue;
        const s = path.join(curSrc, ent.name);
        const d = path.join(curDst, ent.name);
        if (ent.isDirectory()) {
          copyTree(s, d);
        } else {
          fs.copyFileSync(s, d);
        }
      }
    }
    rmStale(src, dst);
    copyTree(src, dst);
  ' "$src" "$dst"
}

convert_antigravity_mcp_config() {
  local target_dir="$1"
  local mcp_path="$target_dir/mcp_config.json"
  [ -f "$mcp_path" ] || return 0
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const [targetDir, mcpPath] = process.argv.slice(1);
    const resolved = path.join(targetDir, "scripts", "mcp-server.mjs").replace(/\\/g, "/");
    const raw = fs.readFileSync(mcpPath, "utf8");
    const updated = raw
      .replace(/\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/mcp-server\.mjs/g, resolved)
      .replace(/\.\/scripts\/mcp-server\.mjs/g, resolved);
    if (updated !== raw) fs.writeFileSync(mcpPath, updated, "utf8");
  ' "$target_dir" "$mcp_path"
}

convert_zcode_subagents() {
  local target_dir="$1"
  local agents_dir="$target_dir/agents"
  [ -d "$agents_dir" ] || return 0
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const agentsDir = process.argv[1];
    for (const f of fs.readdirSync(agentsDir)) {
      if (!f.endsWith(".md")) continue;
      const p = path.join(agentsDir, f);
      const raw = fs.readFileSync(p, "utf8");
      const out = raw
        .replace(/^subagent:\s*\S+\r?\n/gm, "")
        .replace(/^mainAgent:\s*\S+\r?\n/gm, "")
        .replace(/^tools:\s*\[read_file,\s*run_command,\s*manage_task\]/m, "tools: [Read, Bash]");
      if (out !== raw) fs.writeFileSync(p, out, "utf8");
    }
  ' "$agents_dir"
}

# 1. Clean legacy links
for ide_dir in "${IDE_CONFIGS[@]}"; do
  for legacy in "zero-token" "token-diet"; do
    legacy_path="$ide_dir/$legacy"
    if [ -L "$legacy_path" ] || [ -d "$legacy_path" ]; then
      echo "Cleaning legacy link: $legacy_path"
      rm -rf "$legacy_path"
    fi
  done
done

PROCESSED_PLUGINS=()

# 2. Process Core Plugins
for p_path in "$PLUGINS_DIR"/*; do
  if [ -d "$p_path" ]; then
    p_name="$(basename "$p_path")"
    if [ "${#SELECTED_PLUGINS[@]}" -gt 0 ]; then
      matched=false
      for sel in "${SELECTED_PLUGINS[@]}"; do
        if [ "$sel" = "$p_name" ]; then
          matched=true
          break
        fi
      done
      if [ "$matched" != "true" ]; then
        continue
      fi
    elif [ "$PLUGIN_TARGET" != "all" ] && [ "$PLUGIN_TARGET" != "$p_name" ]; then
      continue
    fi
    PROCESSED_PLUGINS+=("$p_name")

    echo -e "\n--> Processing Core Plugin: $p_name"
    for idx in "${!IDE_NAMES[@]}"; do
      ide_name="${IDE_NAMES[$idx]}"
      ide_dir="${IDE_CONFIGS[$idx]}"
      mkdir -p "$ide_dir"
      target_link="$ide_dir/$p_name"

      if [ "$MODE" = "uninstall" ]; then
        if [ -L "$target_link" ] || [ -d "$target_link" ]; then
          echo "[$ide_name] Removing: $target_link"
          rm -rf "$target_link"
        fi
        continue
      fi

      if [ "$MODE" = "dev" ]; then
        rm -rf "$target_link"
        ln -s "$p_path" "$target_link"
        echo "[$ide_name] Linked dev symlink: $target_link -> $p_path"
        continue
      fi

      if [ -L "$target_link" ]; then
        rm -f "$target_link"
      fi
      sync_dir_preserve_data "$p_path" "$target_link"
      if [ "$ide_name" = "Antigravity" ]; then
        convert_antigravity_mcp_config "$target_link"
      elif [ "$ide_name" = "ZCode" ]; then
        convert_zcode_subagents "$target_link"
      fi
      echo "[$ide_name] Synchronized directory: $target_link"
    done
  fi
done

# 3. Process Extension DLCs (opt-in via --with-extensions)
if [ "$INCLUDE_EXTENSIONS" = "true" ] && [ -d "$EXTENSIONS_DIR" ]; then
  for ext_path in "$EXTENSIONS_DIR"/dlc-*; do
    if [ -d "$ext_path" ]; then
      ext_name="$(basename "$ext_path")"
      echo -e "\n--> Processing Extension DLC: $ext_name"
      for ext_dir in "${EXTENSION_TARGETS[@]}"; do
        mkdir -p "$ext_dir"
        target_link="$ext_dir/$ext_name"

        if [ "$MODE" = "uninstall" ]; then
          if [ -L "$target_link" ] || [ -d "$target_link" ]; then
            echo "Removing: $target_link"
            rm -rf "$target_link"
          fi
          continue
        fi

        if [ "$MODE" = "dev" ]; then
          rm -rf "$target_link"
          ln -s "$ext_path" "$target_link"
          echo "  [Linked DLC] $target_link -> $ext_path"
        else
          [ -L "$target_link" ] && rm -f "$target_link"
          sync_dir_preserve_data "$ext_path" "$target_link"
          echo "  [Synced DLC] $target_link"
        fi
      done
    fi
  done
fi

# 4. Synchronize IDE plugin registry (UTF-8 without BOM), deduplicate global mcp_config.json, and link CLI
if [ "${#PROCESSED_PLUGINS[@]}" -gt 0 ]; then
  ENABLED_FLAG=$([ "$MODE" = "uninstall" ] && echo "false" || echo "true")
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const os = require("node:os");
    const [targetIde, enabledRaw, ...plugins] = process.argv.slice(1);
    const enabled = enabledRaw === "true";
    const home = os.homedir();

    if (targetIde === "antigravity" || targetIde === "all") {
      const agyCfg = path.join(home, ".gemini", "config", "config.json");
      if (fs.existsSync(agyCfg)) {
        try {
          const cfg = JSON.parse(fs.readFileSync(agyCfg, "utf8").replace(/^\uFEFF/, ""));
          cfg.plugins = cfg.plugins || {};
          for (const p of plugins) {
            cfg.plugins[p] = { ...(cfg.plugins[p] || {}), enabled };
          }
          fs.writeFileSync(agyCfg, JSON.stringify(cfg, null, 2) + "\n", "utf8");
        } catch {}
      }

      for (const mcpPath of [
        path.join(home, ".gemini", "config", "mcp_config.json"),
        path.join(home, ".gemini", "antigravity", "mcp_config.json")
      ]) {
        if (!fs.existsSync(mcpPath)) continue;
        try {
          const mcp = JSON.parse(fs.readFileSync(mcpPath, "utf8").replace(/^\uFEFF/, ""));
          if (mcp.mcpServers) {
            let changed = false;
            for (const p of plugins) {
              if (Object.prototype.hasOwnProperty.call(mcp.mcpServers, p)) {
                delete mcp.mcpServers[p];
                changed = true;
              }
            }
            if (changed) fs.writeFileSync(mcpPath, JSON.stringify(mcp, null, 2) + "\n", "utf8");
          }
        } catch {}
      }

      const cacheRoot = path.join(home, ".gemini", "antigravity", "mcp");
      for (const stale of ["token-diet", "token-diet_token-diet", "zero-token"]) {
        const p = path.join(cacheRoot, stale);
        if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
      }
    }

    if (targetIde === "zcode" || targetIde === "all") {
      const zcodeCfg = path.join(home, ".zcode", "cli", "config.json");
      if (fs.existsSync(zcodeCfg)) {
        try {
          const zcfg = JSON.parse(fs.readFileSync(zcodeCfg, "utf8").replace(/^\uFEFF/, ""));
          zcfg.plugins = zcfg.plugins || {};
          zcfg.plugins.enabledPlugins = zcfg.plugins.enabledPlugins || {};
          for (const p of plugins) {
            zcfg.plugins.enabledPlugins[p] = enabled;
            zcfg.plugins.enabledPlugins[`${p}@z-plugin`] = enabled;
          }
          fs.writeFileSync(zcodeCfg, JSON.stringify(zcfg, null, 2) + "\n", "utf8");
        } catch {}
      }
    }
  ' "$TARGET_IDE" "$ENABLED_FLAG" "${PROCESSED_PLUGINS[@]}"
fi

if [ "$MODE" != "uninstall" ]; then
  if (cd "$REPO_ROOT" && npm link --silent >/dev/null 2>&1); then
    echo "[CLI] Linked global 'z-plugin' command on PATH"
  else
    echo "[WARN] npm link failed; global 'z-plugin' command was not linked." >&2
  fi
fi

echo -e "\n[SUCCESS] z-plugin suite is synchronized for target '$TARGET_IDE'!"
