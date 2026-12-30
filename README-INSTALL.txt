SKYTHREAD — TDZ INITIALIZATION FIX

This ZIP contains one replacement source file:
  src/components/GameApp.tsx

INSTALL (overwrite):
1. Download and extract this ZIP.
2. Copy the included `src` folder into the ROOT of your SKYTHREAD project.
3. Allow the file `src/components/GameApp.tsx` to be overwritten.
4. Commit and push the change to GitHub.
5. In Render, deploy the latest commit.

WHY THIS PATCH:
The Engine constructor can trigger multiplayer callbacks before `new Engine(...)`
returns. The previous callbacks closed over the `e` const, causing:
  ReferenceError: Cannot access 'Ie' before initialization

This patch reads the instance through `engineRef` inside callbacks, ignores the
very early constructor notification safely, then copies the initial NetClient
state immediately after construction completes.

Only this file is included. No other project files are changed.
