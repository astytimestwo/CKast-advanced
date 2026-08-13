module.exports = {
    packagerConfig: {
        asar: true,
        executableName: 'CKast',
        name: 'CKast',
        ignore: [
            /^\/test($|\/)/,
            /^\/out($|\/)/,
            /^\/\.runtime($|\/)/,
            /^\/public($|\/)/
        ]
    },
    makers: [
        {
            name: '@electron-forge/maker-squirrel',
            config: {
                name: 'CKast',
                authors: 'CKast',
                description: 'Local Samsung TV casting with synchronized PC audio'
            }
        }
    ]
};
