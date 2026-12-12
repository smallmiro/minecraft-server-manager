import coreWebVitals from 'eslint-config-next/core-web-vitals';

// React 18 does not use React Compiler here. Surface its new diagnostics
// while retaining the existing hooks and Core Web Vitals checks.
const config = [
  ...coreWebVitals,
  {
    rules: {
      'react-hooks/immutability': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/use-memo': 'warn',
    },
  },
];

export default config;
