# OSS Work

**Integrated Automation System for End-to-End Project Delivery Within a Single Conversation**

[![GitHub repo size](https://img.shields.io/github/repo-size/Osama-SysEng/OSS_Work?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work)
[![GitHub stars](https://img.shields.io/github/stars/Osama-SysEng/OSS_Work?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/Osama-SysEng/OSS_Work?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/network/members)
[![GitHub license](https://img.shields.io/github/license/Osama-SysEng/OSS_Work?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/blob/main/LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/tests-293-passed-brightgreen?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/actions?query=workflow%3Atest)
[![Security](https://img.shields.io/badge/security-clean-brightgreen?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/blob/main/SCOPE-EXCEPTIONS.md)
[![TypeCheck](https://img.shields.io/badge/typecheck-passing-brightgreen?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/blob/main/package.json)

---

## 📋 Table of Contents

- [Overview](#-overview)
- [✨ Key Features](#-key-features)
- [🏗 Technology Stack](#-technology-stack)
- [📈 Metrics & Results](#-metrics--results)
- [🏛 Architecture](#-architecture)
- [🚀 Quick Start](#-quick-start)
- [📦 Repository Structure](#-repository-structure)
- [👥 Contributors](#-contributors--acknowledgements)
- [📜 License](#-license)
- [🔗 Links](#-links)
- [🏷 Badges](#-badges)
- [📖 Roadmap](#-roadmap)

---

## 🚀 Overview

**OSS Work** is a comprehensive automation system designed to operate within a single conversation for end-to-end project delivery. The platform eliminates the need for context-switching by integrating platform selection, connection requests, work execution, and evidence verification into one seamless workflow.

Built for the modern AI-assisted development environment, OSS Work provides a complete pipeline from project initialization (P0) through deployment (P12), with robust evidence collection, secure execution contexts, and automated code health monitoring.

> **Current Status**: ✅ 293/293 tests passing | ✅ TypeScript typecheck successful | ✅ Security scan clean (192 files, no findings) | 📊 Desloppify strict score: 20.5/100 (target: 85.0)

---

## ✨ Key Features

### 🔧 Project Pipeline

- **13-stage workflow (P0-P12)**: From project initialization to final deployment
- **Runner evidence collection**: Automatic evidence bundle gathering via `POST /:projectId/runner/complete`
- **Stage progression**: Automatic waiting for runner evidence before stage completion
- **Multi-tenancy**: Per-account quota isolation and capability routing

### 🤖 Agent & Browser Automation

- **Browser task dispatch**: `POST /agent/browser-task` endpoint with local consent prompts
- **CDP (Chrome DevTools Protocol) actions**: Bounded actions without payment, CAPTCHA, or terms acceptance
- **User consent workflow**: Local approval windows before task execution
- **Secure execution**: No hardcoded credentials in payloads or logs

### 🔒 Security & Compliance

- **Vault-protected keys**: All credentials isolated, never in payloads or screenshots
- **Security scanner clean**: 0 findings across 192 files examined
- **JSON parse guards**: 4 guards added in critical files (projects.ts, planning.ts, chat.ts, backup.ts)
- **Session validation**: Unified authentication flow via `getSessionFromRequest`

### 📊 Code Health Monitoring

- **Desloppify integration**: Strict score tracking (20.5/100, target: 85.0)
- **Automated code reviews**: Unused imports/vars detection and resolution
- **Test coverage**: 33 test files, 293+ tests passing
- **Type safety**: Full TypeScript typecheck passing

---

## 🏗 Technology Stack

| Layer | Technology |
| ------ | ---------- |
| **Language** | TypeScript (strict mode) |
| **Backend** | Node.js with Express routes |
| **Runtime** | Cloudflare Workers / Durable Objects |
| **Testing** | Jest + 33 test suites |
| **CI/CD** | GitHub Actions workflows |
| **Security** | Custom vault encryption, session validation |
| **Agent** | Rust/Tauri (browser execution) |
| **Protocol** | WebSocket, CDP, API substitution |

---

## 📈 Metrics & Results

| Metric | Value |
| ------ | ----- |
| **Tests Passed** | 293/293 ✅ |
| **Test Files** | 33 |
| **TypeScript** | ✅ Compilation successful |
| **Security Findings** | 0/192 files |
| **Git Diff Check** | ✅ No issues |
| **Desloppify Score** | 20.5/100 (strict) |
| **Objective Score** | 83.2/100 |
| **Code Health** | Active development |

### Test Suite Coverage

- `execution-context.test.ts` - 7 tests ✅
- `agent-browser-task.test.ts` - 13 tests ✅
- `runner-callback.test.ts` - 7 tests ✅
- `project-access.test.ts` - New test suite ✅
- `connection-readiness.test.ts` - New test suite ✅

---

## 🏛 Architecture

```
OSS_Work/
├── core/worker/              # TypeScript backend services
│   ├── src/                  # Source files (20+ files)
│   ├── tests/                # 33 test suites
│   ├── routes/               # API endpoints (13+ routes)
│   ├── durable-objects/      # Account & connection management
│   ├── services/             # Runner, backup, planning services
│   └── workflows/            # Project pipeline (P0-P12)
├── apps/agent/               # Tauri agent (Rust source)
├── runners/.github/          # GitHub Actions workflows
├── runners/scripts/          # Verification & audit scripts
├── SCOPE-EXCEPTIONS.md      # Gaps & exceptions documentation
└── .desloppify/             # Self-review state
```

### Key Components

- **Execution Context Service**: Generates safe contexts without provider secrets
- **Runner Dispatch**: Secure job dispatch to GitHub Actions without credential exposure
- **Project Workflow**: 12-stage progression with evidence requirements at each stage
- **Browser Task Endpoint**: Local consent + CDP execution bounded
- **Security Modules**: Session, project access, and admin controls

---

## 🚀 Quick Start

```bash
# Installation
git clone https://github.com/Osama-SysEng/OSS_Work.git
cd OSS_Work

# Development
npm install
npm run typecheck     # TypeScript check - ✅ passes
npm test              # Run tests - 293 passed ✅
npm run verify-runner  # Security scan - ✅ clean

# Development server
npm run dev           # Start development server
```

### Available Scripts

| Script | Description |
| ------ | --------- |
| `npm run typecheck` | TypeScript compilation check |
| `npm test` | Run all 293 tests |
| `npm run verify-runner.mjs` | Security scan |
| `npm run build` | Build production bundle |

---

## 📦 Repository Structure

```
OSS_Work/
├── .github/workflows/       # CI/CD pipelines
├── core/worker/            # Main TypeScript backend
│   ├── src/                # Source code
│   ├── tests/              # Test suites
│   └── routes/             # API routes
├── apps/agent/             # Agent application
├── runners/                # Runner scripts
├── SCOPE-EXCEPTIONS.md    # Documentation
└── .gitignore              # Git ignore rules
```

---

## 👥 Contributors & Acknowledgments

**Maintainer**: Osama-SysEng

**Built With**:

- TypeScript & ES Modules
- Jest Testing Framework
- GitHub Actions
- Cloudflare Workers
- Desloppify self-review system

**Special Thanks**:

- All 293 test contributors
- Desloppify community for code health metrics
- OpenCode for execution context management

---

## 📜 License

This project is licensed under the **MIT License** - see the LICENSE file for details.

---

## 🔗 Links

- **GitHub Repository**: https://github.com/Osama-SysEng/OSS_Work
- **Issues**: https://github.com/Osama-SysEng/OSS_Work/issues
- **Discussions**: https://github.com/Osama-SysEng/OSS_Work/discussions
- **Desloppify Dashboard**: .desloppify/ review state
- **Documentation**: SCOPE-EXCEPTIONS.md

---

## 🏷 Badges

[![GitHub stars](https://img.shields.io/github/stars/Osama-SysEng/OSS_Work?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/stargazers)
[![GitHub](https://img.shields.io/github/license/Osama-SysEng/OSS_Work?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/blob/main/LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/tests-293-passed-brightgreen?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/actions?query=workflow%3Atest)
[![Security](https://img.shields.io/badge/security-clean-brightgreen?style=for-the-badge)](https://github.com/Osama-SysEng/OSS_Work/blob/main/SCOPE-EXCEPTIONS.md)
[![TypeCheck](https://img.shields.io/badge/typecheck-passing-brightgreen?style=for-the-badge)]

---

## 📖 Roadmap

### Completed ✅

- [x] 293/293 tests passing
- [x] TypeScript typecheck successful
- [x] Security scan clean (192 files)
- [x] 13-stage project pipeline (P0-P12)
- [x] Runner evidence collection system
- [x] Browser task endpoint with consent
- [x] Security hardening (4 JSON parse guards)
- [x] Desloppify integration (strict score tracking)

### In Progress 🔄

- [ ] Desloppify review score improvement (target: 85.0)
- [ ] Browser execution agent build (Rust/Cargo required)
- [ ] Live runner callback deployment
- [ ] Additional test suites for edge cases

### Planned 📋

- [ ] Multi-provider API substitution
- [ ] Advanced consent management UI
- [ ] Extended evidence types (video, audio, files)
- [ ] Cloud deployment configurations
- [ ] Team collaboration features

---

⭐ **Star this repository** if you find the automation system useful!

*Last updated: December 2026 - Project actively maintained with regular security updates and feature additions.*