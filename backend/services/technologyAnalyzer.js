
const analyzeTechnologyStack = (packageJsonContent) => {

    if (!packageJsonContent) {
        return {
            languages: [],
            frameworks: [],
            libraries: [],
            developmentTools: []
        };
    }

    let packageData;

    try {
        packageData = JSON.parse(packageJsonContent);
    } catch (error) {
        throw new Error("Invalid package.json content");
    }

    const dependencies = packageData.dependencies || {};
    const devDependencies = packageData.devDependencies || {};

    const languages = [];
    const frameworks = [];
    const libraries = [];
    const developmentTools = [];

    const frameworkMap = {
        next: "Next.js",
        express: "Express.js",
        "@angular/core": "Angular",
        vue: "Vue.js"
    };

    const libraryMap = {
        react: "React",
        axios: "Axios",
        mongoose: "Mongoose",
        redux: "Redux",
        lodash: "Lodash"
    };

    const toolMap = {
        vite: "Vite",
        webpack: "Webpack",
        jest: "Jest",
        eslint: "ESLint"
    };

    // Detect runtime frameworks and libraries
    for (const dependency of Object.keys(dependencies)) {

        if (frameworkMap[dependency]) {
            frameworks.push(frameworkMap[dependency]);
        }

        if (libraryMap[dependency]) {
            libraries.push(libraryMap[dependency]);
        }
    }

    // Detect development tools
    for (const dependency of Object.keys(devDependencies)) {

        if (toolMap[dependency]) {
            developmentTools.push(toolMap[dependency]);
        }

        if (dependency === "typescript") {
            languages.push("TypeScript");
        }
    }

    return {
        languages,
        frameworks,
        libraries,
        developmentTools
    };
};

module.exports = {
    analyzeTechnologyStack
};
