import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function readJson(file) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

export function writeJsonAtomic(file, value) {
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    const fd = fs.openSync(temporary, 'wx');
    try {
        try {
            fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n');
            fs.fsyncSync(fd);
        } finally {
            fs.closeSync(fd);
        }
        fs.renameSync(temporary, file);
    } finally {
        fs.rmSync(temporary, { force: true });
    }
}

export function sha256(value) {
    return crypto.createHash('sha256').update(value).digest('hex');
}

export function isWithin(root, target) {
    const relative = path.relative(root, target);
    return relative === '' || (
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
    );
}

export function safePath(root, relative) {
    root = path.resolve(root);
    if (typeof relative !== 'string' || !relative || path.isAbsolute(relative))
        throw new Error('Expected relative path');

    const target = path.resolve(root, relative);
    if (!isWithin(root, target))
        throw new Error(`Path escapes root: ${relative}`);

    let current = target;
    while (true) {
        const stat = fs.lstatSync(current, { throwIfNoEntry: false });
        if (stat?.isSymbolicLink())
            throw new Error(`Symbolic link: ${current}`);
        if (current === root) break;
        current = path.dirname(current);
    }
    return target;
}

export function treeManifest(root, { exclude = [] } = {}) {
    root = path.resolve(root);
    const files = Object.create(null);

    function walk(directory) {
        for (const name of fs.readdirSync(directory).sort()) {
            const absolute = path.join(directory, name);
            const relative = path.relative(root, absolute).split(path.sep).join('/');
            if (exclude.includes(relative)) continue;

            const stat = fs.lstatSync(absolute);
            if (stat.isSymbolicLink())
                throw new Error(`Symbolic link: ${relative}`);
            if (stat.isDirectory()) walk(absolute);
            else if (stat.isFile()) files[relative] = sha256(fs.readFileSync(absolute));
            else throw new Error(`Unsupported entry: ${relative}`);
        }
    }

    walk(safePath(root, '.'));
    return { files, digest: sha256(JSON.stringify(files)) };
}

export function assertSeparate(...directories) {
    const paths = directories.map(p => fs.realpathSync(p));
    for (let i = 0; i < paths.length; i++)
        for (let j = i + 1; j < paths.length; j++)
            if (isWithin(paths[i], paths[j]) || isWithin(paths[j], paths[i]))
                throw new Error('Directories must be separate');
    return paths;
}