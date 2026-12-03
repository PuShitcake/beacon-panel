const colors = require('tailwindcss/colors');

const channelColor = (name, fallback) => ({ opacityValue = 1 } = {}) => `hsl(var(${name}, ${fallback}) / ${opacityValue})`;

const gray = Object.fromEntries(Object.entries({
    50: '216 33% 97%',
    100: '214 15% 91%',
    200: '210 16% 82%',
    300: '211 13% 65%',
    400: '211 10% 53%',
    500: '211 12% 43%',
    600: '209 14% 37%',
    700: '209 18% 30%',
    800: '209 20% 25%',
    900: '210 24% 16%',
}).map(([shade, fallback]) => [shade, channelColor(`--panel-gray-${shade}`, fallback)]));

const mutedText = { 500: channelColor('--panel-gray-400', '211 12% 43%') };

module.exports = {
    content: [
        './resources/scripts/**/*.{js,ts,tsx}',
    ],
    theme: {
        extend: {
            fontFamily: {
                header: ['"IBM Plex Sans"', '"Roboto"', 'system-ui', 'sans-serif'],
            },
            colors: {
                black: '#131a20',
                // "primary" and "neutral" are deprecated, prefer the use of "blue" and "gray"
                // in new code.
                primary: colors.blue,
                gray: gray,
                neutral: gray,
                cyan: colors.cyan,
            },
            textColor: {
                gray: mutedText,
                neutral: mutedText,
            },
            fontSize: {
                '2xs': '0.625rem',
            },
            transitionDuration: {
                250: '250ms',
            },
            borderColor: theme => ({
                default: theme('colors.neutral.400', 'currentColor'),
            }),
        },
    },
    plugins: [
        require('@tailwindcss/line-clamp'),
        require('@tailwindcss/forms')({
            strategy: 'class',
        }),
    ]
};
