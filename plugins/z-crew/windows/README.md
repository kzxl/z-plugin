# Z-Crew HQ for Windows

Run `npm run hq:windows` from the repository root or open `Start-HQ.cmd` in File Explorer. The launcher requires Node.js and either Edge or Chrome. HQ opens in a standalone browser app window.

HQ listens on port `4790` and stores its state in `%LOCALAPPDATA%\Z-Crew HQ`. The service continues tracking missions after you close the window. Reopen the launcher to return to the queue.

## Dispatch and review a mission

1. Select **New mission** and enter the Git repository, objective, allowed paths, and verification command. Choose an editor or let HQ route the work to an available agent.
2. Track the mission in **Mission workflow**. Select a follow-up to see who reported it, who is assigned, and the review evidence.
3. Use **Agents** to check workloads or assign another mission. Use **Details** to inspect the repository, target branch, verification result, and recent activity.
4. When the mission is **Ready to merge**, select **View diff** in **Mission overview**. Select **Merge changes** to confirm the merge into the displayed target branch.

The **Missions** queue puts work that needs attention first, followed by active work, queued work, and history.

Run `npm run hq:windows -- -NoWindow` to start the local service without opening a window. To use a different port, pass `-Port` to `Start-HQ.ps1`.
