import type {
    Assignment, BinaryExpression, BooleanConstant, Condition, Datatype, DistanceSensor, DistanceUnit,
    FunctionCall, FunctionDef, Loop, Movement, MovementDirection, NumberConstant, Parameter, Return,
    RoboMlVisitor, RobotMLProgram, Rotation, RotationDirection, SetSpeed, Statement, TimeSensor,
    UnaryExpression, VariableDecla, VariableRef
} from './robo-ml-visitor.js';

/**
 * Partie fixe du programme Arduino, reprise de l'exemple du prof
 * (compiler/Arduino Example/program/RB0021_Omni4WD_PID/exemple_square.ino).
 * Elle ne dépend pas du programme RoboML : bibliothèques, roues, setup(),
 * capteur de distance, et loop() qui appelle la fonction entry() du programme.
 */
const ARDUINO_HEADER = `#include <PinChangeInt.h>
#include <PinChangeIntConfig.h>
#include <EEPROM.h>
#define _NAMIKI_MOTOR // for Namiki 22CL-103501PG80:1
#include <fuzzy_table.h>
#include <PID_Beta6.h>
#include <MotorWheel.h>
#include <Omni4WD.h>

irqISR(irq1, isr1);
MotorWheel wheel1(3, 2, 4, 5, &irq1);
irqISR(irq2, isr2);
MotorWheel wheel2(11, 12, 14, 15, &irq2);
irqISR(irq3, isr3);
MotorWheel wheel3(9, 8, 16, 17, &irq3);
irqISR(irq4, isr4);
MotorWheel wheel4(10, 7, 18, 19, &irq4);
Omni4WD Omni(&wheel1, &wheel2, &wheel3, &wheel4);

int speed = 30;
long dist_accel;
long delaying;

void setup()
{
    TCCR1B = TCCR1B & 0xf8 | 0x01; // Pin9,Pin10 PWM 31250Hz
    TCCR2B = TCCR2B & 0xf8 | 0x01; // Pin3,Pin11 PWM 31250Hz

    Omni.PIDEnable(0.31, 0.01, 0, 10);
}

// Capteur ultrason sur la pin 6, renvoie une distance en mm
long senseDistance()
{
    long duration;
    pinMode(6, OUTPUT);
    digitalWrite(6, LOW);
    delayMicroseconds(2);
    digitalWrite(6, HIGH);
    delayMicroseconds(5);
    digitalWrite(6, LOW);
    pinMode(6, INPUT);
    duration = pulseIn(6, HIGH);
    delay(100);

    return duration / 29 / 2 * 10;
}

void loop()
{
    entry();
}
`;

/** Types RoboML -> types C++ (comme dans l'exemple du prof, un number devient un long). */
const CPP_TYPES: Record<Datatype, string> = {
    void: 'void',
    number: 'long',
    bool: 'bool'
};

/** Direction RoboML -> méthode de la bibliothèque Omni4WD (voir Omni4WD.h). */
const MOVE_COMMANDS: Record<MovementDirection, string> = {
    Forward: 'setCarAdvance',
    Backward: 'setCarBackoff',
    Left: 'setCarLeft',
    Right: 'setCarRight'
};

const ROTATE_COMMANDS: Record<RotationDirection, string> = {
    Clock: 'setCarRotateRight',
    Anticlock: 'setCarRotateLeft'
};

/**
 * Compilateur RoboML -> Arduino.
 * Chaque visitXxx renvoie le code C++ (un string) du nœud visité.
 * Un nœud qui contient d'autres nœuds demande leur code avec `enfant.accept(this)`
 * puis l'assemble avec le sien.
 */
export class RoboMlCompiler implements RoboMlVisitor {

    // ---------- Programme et fonctions ----------

    visitRobotMLProgram(node: RobotMLProgram): string {
        const functions = node.functions.map(f => f.accept(this)).join('\n\n');
        return `${ARDUINO_HEADER}\n${functions}\n`;
    }

    visitFunctionDef(node: FunctionDef): string {
        const params = node.parameters.map(p => p.accept(this)).join(', ');
        return `${CPP_TYPES[node.returnType]} ${node.name}(${params})\n{\n${this.block(node.body)}\n}`;
    }

    visitParameter(node: Parameter): string {
        return `${CPP_TYPES[node.type]} ${node.name}`;
    }

    // ---------- Instructions (Statements) ----------

    visitVariableDecla(node: VariableDecla): string {
        const declaration = `${CPP_TYPES[node.type]} ${node.name}`;
        return node.initialValue
            ? `${declaration} = ${node.initialValue.accept(this)};`
            : `${declaration};`;
    }

    visitAssignment(node: Assignment): string {
        // node.variable est une Reference : la variable elle-même est dans .ref
        return `${node.variable.ref!.name} = ${node.value.accept(this)};`;
    }

    visitLoop(node: Loop): string {
        return `while (${node.condition.accept(this)})\n{\n${this.block(node.body)}\n}`;
    }

    visitCondition(node: Condition): string {
        let code = `if (${node.condition.accept(this)})\n{\n${this.block(node.thenBranch)}\n}`;
        if (node.elseBranch.length > 0) {
            code += `\nelse\n{\n${this.block(node.elseBranch)}\n}`;
        }
        return code;
    }

    visitReturn(node: Return): string {
        return node.expression ? `return ${node.expression.accept(this)};` : 'return;';
    }

    visitSetSpeed(node: SetSpeed): string {
        // Le "/ 5" vient de l'exemple du prof : setSpeed(150 in mm) donne speed = 150 / 5;
        return `speed = ${this.toMillimeters(node.speed.accept(this), node.unit)} / 5;`;
    }

    visitMovement(node: Movement): string {
        const distance = this.toMillimeters(node.distance.accept(this), node.unit);
        return this.motionBlock(MOVE_COMMANDS[node.direction], distance);
    }

    visitRotation(node: Rotation): string {
        // Une rotation est traitée comme un déplacement : 1 degré = 2.4638813 mm parcourus par les roues
        const distance = `(${node.angle.accept(this)} * 2.4638813)`;
        return this.motionBlock(ROTATE_COMMANDS[node.direction], distance);
    }

    // ---------- Expressions ----------

    visitFunctionCall(node: FunctionCall): string {
        // Pas de ";" ici : un FunctionCall peut aussi être une expression (ex : x = f() + 1).
        // Le ";" est ajouté dans block() quand il est utilisé comme instruction.
        const args = node.arguments.map(a => a.accept(this)).join(', ');
        return `${node.function.ref!.name}(${args})`;
    }

    visitBinaryExpression(node: BinaryExpression): string {
        return `(${node.left.accept(this)} ${node.operator} ${node.right.accept(this)})`;
    }

    visitUnaryExpression(node: UnaryExpression): string {
        return `(${node.operator}${node.operand.accept(this)})`;
    }

    visitNumberConstant(node: NumberConstant): string {
        return String(node.value);
    }

    visitBooleanConstant(node: BooleanConstant): string {
        return node.value ? 'true' : 'false';
    }

    visitVariableRef(node: VariableRef): string {
        return node.variable.ref!.name;
    }

    visitDistanceSensor(node: DistanceSensor): string {
        // senseDistance() renvoie des mm ; sans unité précisée, on garde des mm
        return this.fromMillimeters('senseDistance()', node.unit ?? 'mm');
    }

    visitTimeSensor(_node: TimeSensor): string {
        // millis() : nombre de millisecondes depuis le démarrage de la carte
        return 'millis()';
    }

    // ---------- Fonctions utilitaires ----------

    /** Compile une liste d'instructions et indente chaque ligne de 4 espaces. */
    private block(statements: Statement[]): string {
        return statements
            .map(statement => {
                const code: string = statement.accept(this);
                return statement.$type === 'FunctionCall' ? `${code};` : code;
            })
            .join('\n')
            .split('\n')
            .map(line => `    ${line}`)
            .join('\n');
    }

    /**
     * Bloc de mouvement repris de l'exemple du prof. Les constantes sont des valeurs
     * d'étalonnage du robot : 2.994... = distance d'accélération par unité de vitesse,
     * 167 = facteur de conversion en millisecondes.
     */
    private motionBlock(command: string, distanceInMm: string): string {
        return [
            'dist_accel = speed * 2.9940119760479043;',
            `delaying = (167 * (${distanceInMm} - dist_accel)) / speed;`,
            'if (delaying < 0) delaying = 0;',
            `Omni.${command}(speed);`,
            'Omni.setCarSpeedMMPS(speed, 500);',
            'delay(delaying);',
            'Omni.setCarSlow2Stop(500);',
            'delay(500);'
        ].join('\n');
    }

    /** Convertit une expression C++ exprimée dans `unit` en millimètres. */
    private toMillimeters(code: string, unit: DistanceUnit): string {
        switch (unit) {
            case 'mm': return code;
            case 'cm': return `(${code} * 10)`;
            case 'm': return `(${code} * 1000)`;
        }
    }

    /** Convertit une expression C++ exprimée en millimètres vers `unit`. */
    private fromMillimeters(code: string, unit: DistanceUnit): string {
        switch (unit) {
            case 'mm': return code;
            case 'cm': return `(${code} / 10)`;
            case 'm': return `(${code} / 1000)`;
        }
    }
}
