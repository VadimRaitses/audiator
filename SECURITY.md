# Security policy

## Reporting a vulnerability

Please report issues involving unauthorized file access, unintended writes or deletion, or exposure of private library data privately.

On GitHub, open the repository’s **Security** tab and choose **Report a vulnerability** if available. Follow [GitHub’s private reporting instructions](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately).

If private reporting is unavailable, open a public issue asking the maintainer for a private contact channel. Leave out vulnerability details, reproduction steps and sensitive data until a private channel is available.

In the private report, include the affected commit or version, macOS and Node.js versions, expected and observed behavior, impact, and steps to reproduce with disposable files. Redact personal paths, volume names and session tokens. Do not attach your library database or personal music.

## Scope and precautions

The current development branch is the starting point for investigating reports. No older release has a guaranteed maintenance period.

Audiator runs on the local loopback interface. Keep it local and avoid exposing its port over a network. The application writes directly to files and deletion bypasses Trash. Keep separate backups of music you cannot replace.
