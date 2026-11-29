import { readFileSync, writeFileSync } from 'node:fs';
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

function imageParts(reference, name) {
  const normalizedReference = requireValue(reference, `${name} image reference`);
  const separator = normalizedReference.lastIndexOf('@');

  if (separator <= 0 || separator !== normalizedReference.indexOf('@')) {
    throw new Error(`${name} image reference has an invalid format`);
  }

  return {
    image: normalizedReference.slice(0, separator),
    digest: normalizedReference.slice(separator + 1)
  };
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

export function validateReleaseManifest(value, expectedImages = {}) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('release manifest must be an object');
  }

  const manifest = value;
  const keys = Object.keys(manifest).sort();
  const expectedKeys = ['botImage', 'commit', 'createdAt', 'portalImage', 'schemaVersion'];
  if (keys.length !== expectedKeys.length || keys.some((key, index) => key !== expectedKeys[index])) {
    throw new Error('release manifest has an unexpected schema');
  }
  if (manifest.schemaVersion !== 1) {
    throw new Error('release manifest has an unsupported schema version');
  }

  const bot = imageParts(manifest.botImage, 'bot');
  const portal = imageParts(manifest.portalImage, 'portal');
  if (expectedImages.botImage !== undefined && bot.image !== expectedImages.botImage) {
    throw new Error('release manifest bot image does not match this repository');
  }
  if (expectedImages.portalImage !== undefined && portal.image !== expectedImages.portalImage) {
    throw new Error('release manifest portal image does not match this repository');
  }

  return createReleaseManifest({
    commit: manifest.commit,
    createdAt: manifest.createdAt,
    botImage: bot.image,
    botDigest: bot.digest,
    portalImage: portal.image,
    portalDigest: portal.digest
  });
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
  if (process.argv[2] === '--validate') {
    if (!process.argv[3] || process.argv[4]) {
      throw new Error('usage: create-release-manifest.mjs --validate <manifest-path>');
    }

    let value;
    try {
      value = JSON.parse(readFileSync(process.argv[3], 'utf8'));
    } catch (error) {
      throw new Error('could not read release manifest', { cause: error });
    }
    validateReleaseManifest(value, {
      ...(process.env.BOT_IMAGE ? { botImage: process.env.BOT_IMAGE } : {}),
      ...(process.env.PORTAL_IMAGE ? { portalImage: process.env.PORTAL_IMAGE } : {})
    });
    return;
  }

  if (process.argv[2]) {
    throw new Error('usage: create-release-manifest.mjs');
  }

  const manifest = createReleaseManifestFromEnvironment();
  writeReleaseManifest(process.env.RELEASE_MANIFEST_PATH ?? 'release-manifest.json', manifest);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main();
}
