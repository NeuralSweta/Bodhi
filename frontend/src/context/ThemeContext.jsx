
import {
  createContext,
  useContext,
  useEffect,
  useState,
} from 'react';

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  // Load saved theme; default to dark mode.
  const [theme, setTheme] = useState(() => {
    try {
      return localStorage.getItem('bodhi-theme') || 'dark';
    } catch {
      return 'dark';
    }
  });

  // Apply theme to the HTML root element.
  useEffect(() => {
    const root = document.documentElement;

    root.classList.remove('dark', 'light');
    root.classList.add(theme);

    try {
      localStorage.setItem('bodhi-theme', theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme]);

  // Toggle between dark and light.
  const toggle = () => {
    setTheme((currentTheme) =>
      currentTheme === 'dark' ? 'light' : 'dark'
    );
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        toggle,
        isDark: theme === 'dark',
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

// Custom hook for accessing theme anywhere.
export function useTheme() {
  const context = useContext(ThemeContext);

  if (!context) {
    throw new Error(
      'useTheme must be used inside ThemeProvider'
    );
  }

  return context;
}
