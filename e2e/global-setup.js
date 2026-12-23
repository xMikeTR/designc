// Runs once before any worker starts. Requiring `electron` downloads its binary when node_modules lacks it (a fresh checkout);
// left to the workers, each of them downloads at once into the same folder and some fail to launch.
module.exports = async () => { require('electron'); };
