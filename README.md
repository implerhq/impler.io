<a name="readme-top"></a>

<div align="center">
  <a href="https://impler.io?utm_source=github" target="_blank">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/implerhq/impler.io/assets/50201755/7695ab1a-29f2-475c-976a-a74c9dfd60cc">
    <source media="(prefers-color-scheme: light)" srcset="https://github.com/implerhq/impler.io/assets/50201755/8ac1e6f3-37a1-40ac-bdb9-53e1a0702bbc">
    <img alt="Impler Logo" src="https://github.com/implerhq/impler.io/assets/50201755/7695ab1a-29f2-475c-976a-a74c9dfd60cc" width="280"/>
  </picture>
  </a>
</div>

<br />

<p align="center">
  <a href="https://github.com/implerhq/impler.io/graphs/contributors">
    <img src="https://img.shields.io/github/contributors/implerhq/impler.io.svg?style=for-the-badge" alt="Impler Contributors" />
  </a>
  <a href="https://github.com/implerhq/impler.io/network/members">
    <img src="https://img.shields.io/github/forks/implerhq/impler.io.svg?style=for-the-badge" alt="Impler Forks" />
  </a>
  <a href="https://github.com/implerhq/impler.io/issues">
    <img src="https://img.shields.io/github/issues/implerhq/impler.io.svg?style=for-the-badge" alt="Impler Issues" />
  </a>
  <a href="https://github.com/implerhq/impler.io/stargazers">
    <img src="https://img.shields.io/github/stars/implerhq/impler.io.svg?style=for-the-badge" alt="Impler Stars" />
  </a>
</p>

<h1 align="center">Readymade and scalable data import experience for developers</h1>
<div align="center">Simple and intuitive way to onboard users data via guided import widget</div>

<br />

<div align="center">
  <p align="center">
    <a href="https://docs.impler.io"><strong>Explore the docs »</strong></a>
    <br />
    <a href="https://web.impler.io">See it first hand</a>
    ·
    <a href="https://discord.impler.io">Meet the team</a>
    ·
    <a href="https://github.com/implerhq/impler.io/issues/new?assignees=&labels=&template=bug_report.md&title=">Report Bug</a>
    ·
    <a href="https://github.com/implerhq/impler.io/issues/new?assignees=&labels=&template=feature_request.md&title=">Request Feature</a>
  </p>
</div>

## Why Impler?

Impler provides an embeddable, scalable and ready-made data import experience for your product. You do not need to build and maintain your own pipeline for importing customer data: integrate Impler in a few steps and the import experience is ready in minutes.

## Features

- Guided, responsive import widget for CSV and Excel files, plus direct data entry
- Static and dynamic validations: required, unique, unique combinations, range, length, digits, regex, dates and select lists
- Auto-generated Excel templates with Excel-side validations and column descriptions
- Review step to fix or delete invalid rows before the import completes
- Delivery to webhooks, Bubble.io or your frontend, with a configurable output format
- Default and dynamic schemas, custom validation code and event hooks for the widget lifecycle
- Image columns with a configurable maximum image size
- Scheduled imports from RSS/XML feeds

## Getting Started

The best way to explore the possibilities of the platform is by creating your Import. Head over to [web portal](https://web.impler.io) and setup your account.

After setting up your account, you can create an import and add columns to it. Once columns are added you're ready to import data.

There are two ways:
1. Click the `Import` button to open the import widget from the web portal.
2. Embed the import widget into your application.

To integrate Impler into a React application, install the package:

```bash
npm install @impler/react
```

Add the embed script to your app before the closing `body` tag:
```html
<script type="text/javascript" src="https://embed.impler.io/embed.umd.min.js" async></script>
```

```ts
import { useImpler } from '@impler/react';
        
const { showWidget, isImplerInitiated } = useImpler({
    templateId: "<TEMPLATE_ID>",
    projectId: "<PROJECT_ID>",
    accessToken: "<ACCESS_TOKEN>",
});

<button disabled={!isImplerInitiated} onClick={showWidget}>
    Import
</button>
```

## Running Impler Locally

Requirements: Node.js v20.13.1, pnpm 8.9.0, MongoDB, RabbitMQ and S3-compatible storage (MinIO, LocalStack or AWS S3).

```bash
pnpm install
pnpm setup:project
docker compose -f docker/dependencies.compose.yml up -d   # MongoDB, RabbitMQ and MinIO

pnpm start:api
pnpm start:queue-manager
pnpm start:web       # http://localhost:4200
pnpm start:widget
pnpm start:embed
```

See the [Contribution Guidelines](https://github.com/implerhq/impler.io/blob/next/CONTRIBUTING.md) for the full setup.

## Self-Hosting

`docker/docker-compose.yml` runs the API, queue manager, web portal, widget, embed script, MongoDB, RabbitMQ and MinIO. Before going to production:

- set a long random `JWT_SECRET` and your own MongoDB, RabbitMQ and storage credentials;
- serve the web portal, API, widget and embed script over HTTPS and set `COOKIE_DOMAIN` to your root domain;
- allow the widget origin in the storage bucket's CORS rules so the widget can download sample files.

## Testing

All features and bug fixes must be tested. Unit tests use Mocha and Chai:

```bash
pnpm test:api
```

Code style is enforced with ESLint and Prettier through the pre-commit hook.

## Contributing

Contributions are welcome. You can:

- help with open issues or create your own;
- share ideas and feedback on [Discord](https://discord.impler.io);
- write tutorials and blog posts;
- request a feature by opening an issue with the `enhancement` label;
- report a bug with the steps to reproduce it.

To propose a change, fork the repository and open a pull request.

## Need Help?

If you run into errors or have questions, join our [Discord server](https://discord.impler.io) and ask the team.

## Workspace with Gitpod

[![Open in Gitpod](https://gitpod.io/button/open-in-gitpod.svg)](https://gitpod.io/#https://github.com/implerhq/impler.io)

## Quick Links

- [Home page](https://impler.io?utm_source=github)
- [Documentation](https://docs.impler.io)
- [Contribution Guidelines](https://github.com/implerhq/impler.io/blob/next/CONTRIBUTING.md)
- [Run Impler Locally](https://docs.impler.io/community/run-impler-locally)

## License

Impler is licensed under the MIT License. See the [LICENSE](https://github.com/implerhq/impler.io/blob/next/LICENSE) file for details.

If Impler is useful to you, please consider giving the project a star.
