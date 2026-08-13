const fs = require('fs');
const path = require('path');

class SessionStore {
    constructor(filePath) {
        this.filePath = filePath;
    }

    load() {
        try {
            return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        } catch (_err) {
            return null;
        }
    }

    save(state) {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        const temporaryPath = this.filePath + '.tmp';
        fs.writeFileSync(temporaryPath, JSON.stringify(state, null, 2), 'utf8');
        fs.renameSync(temporaryPath, this.filePath);
        return state;
    }

    clear() {
        try {
            fs.unlinkSync(this.filePath);
        } catch (err) {
            if (err.code !== 'ENOENT') throw err;
        }
    }
}

module.exports = {
    SessionStore
};
