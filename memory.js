import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const MEMORY_DIR = path.join(process.cwd(), 'faldo-memory');
const MAX_FACTS = 20;

function isValidSessionId(sessionId) {
  return typeof sessionId === 'string' &&
    /^[a-zA-Z0-9-]{1,100}$/.test(sessionId);
}

function getMemoryPath(sessionId) {
  if (!isValidSessionId(sessionId)) {
    throw new Error('Session ID tidak valid');
  }

  return path.join(MEMORY_DIR, `${sessionId}.json`);
}

export async function loadMemory(sessionId) {
  const filePath = getMemoryPath(sessionId);

  try {
    const data = await fs.readFile(filePath, 'utf8');
    const memory = JSON.parse(data);

    if (!Array.isArray(memory.facts)) {
      throw new Error('Format memori tidak valid');
    }

    const validFacts = memory.facts.filter(
      fact => typeof fact === 'string' &&
        fact.trim().length > 0 &&
        fact.trim().length <= 200
    );

    return {
      facts: validFacts.slice(-MAX_FACTS).map(fact => fact.trim())
    };
  } catch (error) {
    if (error.code === 'ENOENT') {
      return { facts: [] };
    }

    throw error;
  }
}

export async function saveMemory(sessionId, memory) {
  if (!memory || !Array.isArray(memory.facts)) {
    throw new Error('Data memori tidak valid');
  }

  await fs.mkdir(MEMORY_DIR, { recursive: true });

  const validFacts = memory.facts.filter(
    fact => typeof fact === 'string' &&
      fact.trim().length > 0 &&
      fact.trim().length <= 200
  );

  const safeMemory = {
    facts: validFacts.slice(-MAX_FACTS).map(fact => fact.trim())
  };

  const filePath = getMemoryPath(sessionId);
  const tempPath = `${filePath}.${randomUUID()}.tmp`;

  await fs.writeFile(
    tempPath,
    JSON.stringify(safeMemory, null, 2),
    { encoding: 'utf8', mode: 0o600 }
  );

  await fs.rename(tempPath, filePath);

  return safeMemory;
}
