# Repository Guidelines

## Project Structure

- `src/main.tsx` mounts `src/App.tsx`, which coordinates VM selection, ACL actions, and dialogs. Keep feature panels in `src/components/`, modal dialogs in `src/components/dialogs/`, shadcn/ui primitives in `src/components/ui/`, domain types/API/helpers in `src/lib/` (`types.ts`, `api.ts`, `rules.ts`, `utils.ts`), and browser-only mock data in `src/demo.ts`.
- `src-tauri/src/main.rs` registers thin Tauri commands backed by `validation.rs` (input checks), `acl.rs` (`PlanStore` and TCP probing), `images.rs` (Windows regional ISO cache and streaming download), `bridge.rs` (embedded PowerShell script execution), and `dev_session.rs` (development UAC relay).
- `src-tauri/scripts/` splits Hyper-V logic into `common.ps1` (mutex/path/VM discovery), `acl.ps1` (extended ACL inspection and safe writes), and `vm.ps1` (create, delete, power lifecycle), routed by `src-tauri/guard.ps1`.
- `tests/` contains PowerShell simulations and Playwright browser tests. Application icons live in `src-tauri/icons/`, with `icon.svg` at the repository root.

## Build and Development

Run commands from the repository root on Windows. Desktop builds require Rust MSVC, Visual Studio C++ Build Tools, and WebView2.

- `npm ci` installs dependencies from the lockfile.
- `npm run dev` starts the simulated browser UI on port 1420.
- `npm run tauri dev` launches the desktop app against real Hyper-V. Keep the development server unprivileged.
- `npm run build` type-checks TypeScript and builds the frontend.
- `npm run tauri build -- --no-bundle` produces `src-tauri/target/release/vm-proxy-guard.exe`.

## Coding Style

Use two spaces for TypeScript and CSS, four for Rust and PowerShell. Use PascalCase for React components, camelCase for TypeScript functions, and snake_case for Rust commands. Format changed frontend files with `npx prettier --write <path>` and Rust with `cargo fmt --manifest-path src-tauri/Cargo.toml`.

## Testing and Network Safety

- `npm test` runs the in-memory ACL simulation in `tests/guard.ps1`. Cover stale previews, multiple adapters, DHCP preservation, and partial writes when changing rule handling.
- `cargo test --manifest-path src-tauri/Cargo.toml --release` checks input validation and PowerShell communication.
- `npx playwright test` runs `tests/*.spec.ts` in Edge. Stop any existing Vite server first. Name tests after observable user behavior.

Preserve default-deny rules during node changes. Verify cleanup by reading rules back. Follow the README checklist on an isolated VM before claiming live traffic protection.

## Commits and Pull Requests

This checkout has no Git history to establish a commit convention. Use short imperative subjects such as `Reject stale ACL previews`. In pull requests, describe the behavior change, link relevant issues, and list tests run. Include screenshots for UI changes and distinguish simulated results from live Hyper-V checks.
