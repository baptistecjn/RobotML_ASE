import type { RobotMLProgram } from '../language/generated/ast.js';
import type { RobotMLProgram as VisitableRobotMLProgram } from '../semantics/robo-ml-visitor.js';
import { RoboMlCompiler } from '../semantics/compiler.js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractDestinationAndName } from './cli-util.js';

/**
 * Compile un programme RoboML en sketch Arduino et l'écrit sur le disque.
 * @returns le chemin du fichier .ino généré
 */
export function generateArduino(model: RobotMLProgram, filePath: string, destination: string | undefined): string {
    const data = extractDestinationAndName(filePath, destination);

    // L'IDE Arduino exige qu'un sketch "square.ino" soit dans un dossier "square/"
    const sketchDirectory = path.join(data.destination, data.name);
    const generatedFilePath = path.join(sketchDirectory, `${data.name}.ino`);

    // Le model est typé avec l'interface Langium, qui n'a pas de méthode accept().
    // À l'exécution, le weaver l'a ajoutée : on convertit donc vers le type du visitor.
    const program = model as unknown as VisitableRobotMLProgram;
    const arduinoCode: string = program.accept(new RoboMlCompiler());

    fs.mkdirSync(sketchDirectory, { recursive: true });
    fs.writeFileSync(generatedFilePath, arduinoCode);
    return generatedFilePath;
}
