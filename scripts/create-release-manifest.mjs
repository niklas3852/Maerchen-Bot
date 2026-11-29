import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const commitPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^sha256:[a-f0-9]{64}$/;
const ghcrImagePattern = /^ghcr\.io\/[a-z0-9]+(?:[._-][a-z0-9]+)*\/[a-z0-9]+(?:[._-][a-z0-9]+)*$/;
const isoTimestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

function requireValue(value, name) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${name} must be set`);
  }

  return value.trim();
}

function requireMatch(value, pattern, name) {
  const normalized = requireValue(value, name);

  if (!pattern.test(normalized)) {
    throw new Error(`${name} has an invalid format`);
  }

  return normalized;
}

function immutableImageReference(image, digest, name) {
  const normalizedImage = requireMatch(image, ghcrImagePattern, `${name} image`);
  const normalizedDigest = requireMatch(digest, digestPattern, `${name} digest`);

  return `${normalizedImage}@${normalizedDigest}`;
}

export function createReleaseManifest({ commit, createdAt, botImage, botDigest, portalImage, portalDigest }) {
  const normalizedCreatedAt = requireMatch(createdAt, isoTimestampPattern, 'release creation timestamp');

  if (Number.isNaN(Date.parse(normalizedCreatedAt))) {
    throw new Error('release creation timestamp is invalid');
  }

  return {
    schemaVersion: 1,
    commit: requireMatch(commit, commitPattern, 'commit SHA'),
    createdAt: normalizedCreatedAt,
    botImage: immutableImageReference(botImage, botDigest, 'bot'),
    portalImage: immutableImageReference(portalImage, portalDigest, 'portal')
  };
}

export function createReleaseManifestFromEnvironment(environment = process.env) {
  return createReleaseManifest({
    commit: environment.RELEASE_SHA,
    createdAt: environment.RELEASE_CREATED_AT,
    botImage: environment.BOT_IMAGE,
    botDigest: environment.BOT_IMAGE_DIGEST,
    portalImage: environment.PORTAL_IMAGE,
    portalDigest: environment.PORTAL_IMAGE_DIGEST
  });
}

export function writeReleaseManifest(outputPath, manifest) {
  const normalizedOutputPath = requireValue(outputPath, 'release manifest output path');
  writeFileSync(normalizedOutputPath, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o644 });
}

function main() {
  const manifest = createReleaseManifestFromEnvironment();
  writeReleaseManifest(process.env.RELEASE_MANIFEST_PATH ?? 'release-manifest.json', manifest);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
