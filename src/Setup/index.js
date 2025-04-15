import FS from 'fs/promises';
import {fileURLToPath} from 'url';
import path from 'path';

class Setup {

	static from(){
		const instance = new Setup();
		return instance;
	}

	async local(){
		const promises = [];

		promises.push(this.#createDirectory('.lambda'));
		promises.push(this.#createDirectory('.lambda/test_data'));
		promises.push(this.#createDirectory('src'));

		promises.push(this.#writeFile('.env'));
		promises.push(this.#writeFile('src/index.js'));
		promises.push(this.#writeFile('.lambda/.env'));
		promises.push(this.#writeFile('.lambda/config.json'));
		promises.push(this.#writeFile('.lambda/README.md'));
		promises.push(this.#writeFile('.lambda/test_data/context.json'));
		promises.push(this.#writeFile('.lambda/test_data/event.json'));

		return Promise.all(promises);
	}

	async #writeFile(filename){

		const __dirname = this.#getModuleDirectoryAsAbsolutePath();

		return FS.access(filename).then(
			function(){
				console.log("\t",`🙅 📄 File Exists Already. Will not overwrite: ${filename}`);
			},
			function(error){
				return FS.readFile(`${__dirname}/Content/${filename}`).then(
					function(data){
						return FS.writeFile(filename,data).then(function(){
							console.log("\t",`✅ Created local file: ${filename}`);
						});
					},
					function(error){
						console.error(error);
					}
				);
			}
		);
	}

	async #createDirectory(dirname){
		const relativePathToDirectory = `${dirname}`;

		await FS.mkdir(relativePathToDirectory, { recursive: false }).then(
			function(){
				console.log("\t",`✅ Created local directory: ${relativePathToDirectory}`);
			},function(error){
				switch(error.code){
					case 'EEXIST':
						console.log("\t",`🙅 📁 Directory Exists Already: ${relativePathToDirectory}`);
						break;
					default:
						console.error(error);
				}
			}
		);
	}

	#getModuleDirectoryAsAbsolutePath(){
		const __filename = fileURLToPath(import.meta.url);
		const __dirname = path.dirname(__filename);
		// console.log(`CWD name 👉️ ${__dirname}`);
		return __dirname;
	}

};

export default Setup.from();