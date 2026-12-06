# Kazkar.ai for Foundry VTT

Import the session chronicles and lore wiki that [Kazkar.ai](https://kazkar.ai/integrations/foundry) writes from your recorded tabletop sessions into Foundry journals.

[Kazkar.ai](https://kazkar.ai/integrations/foundry) is a Discord bot that records your D&D and TTRPG sessions and writes them up: a narrative chronicle per session, and a lore wiki of every NPC, place, item and faction your table meets. This module brings that into your Foundry world, so recaps and NPC notes sit next to your scenes and actors.

## What it does

- **One journal entry per session**: the chronicle, highlights, epilogue, and a summary page with key events, decisions and open threads.
- **One journal entry per lore entity** (characters, locations, items, factions): a portrait, an editable **Description** page, and a read-only **Details** page (aliases, status, relations and a per-session timeline).
- **Cross-linked**: every name Kazkar mentions becomes a Foundry content link to its entry.
- **Ask your campaign**: type `/kazkar <question>` in chat (or `/kazkar ultra <question>` for a whole-campaign scan) and Kazkar answers from the chronicles and lore, whispered back to you.
- **Push edits back**: rename an entry or edit its Description page, then **Push to Kazkar** (or turn on auto-push) to sync the change to your campaign wiki. Needs a write-enabled key.
- **Safe re-imports**: running it again updates the entries it created. A Description you've edited is never overwritten, pages you add yourself are kept, and entries you move to other folders stay where you put them.
- Entries are GM-only by default. Turn on *Players can view imported entries* to share them.

## Setup

1. Install from Foundry's module browser (search "Kazkar"), or paste this manifest URL:
   `https://github.com/FriendlyOneDev/kazkar-foundry/releases/latest/download/module.json`
2. Sign in at [kazkar.ai](https://kazkar.ai/integrations/foundry) and open **Dashboard → Connections**. Create a key (read-only is enough to import and ask; create a write-enabled key if you want to push edits back).
3. In Foundry: **Game Settings → Configure Settings → Kazkar.ai**, paste the key.
4. Open the **Journal** sidebar and click **Import from Kazkar**. Pick a campaign and import.

The key is stored in your browser only (client setting) and is sent only to `kazkar.ai`.

## Requirements

- Foundry VTT v12 or v13. Works with any game system.
- A Kazkar.ai account with at least one recorded session. The free plan works.

## Development

```bash
npm test        # node --test, no dependencies
npm run build   # kazkar.zip for a release
```

## License

MIT
