import React from 'react';
import { LogOut, X } from 'lucide-react';

/**
 * Reusable confirmation modal before signing out of Project Vault
 */
const LogoutConfirmModal = ({ isOpen, isLoggingOut, onCancel, onConfirm }) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4 animate-fadeIn"
      role="dialog"
      aria-modal="true"
      aria-labelledby="logout-modal-title"
    >
      <div className="w-full max-w-sm bg-white border border-stone-200 rounded-2xl shadow-2xl p-6 space-y-5 relative">
        <button
          type="button"
          onClick={onCancel}
          disabled={isLoggingOut}
          aria-label="Close modal"
          className="absolute right-4 top-4 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex flex-col items-center text-center space-y-3">
          <div className="w-12 h-12 rounded-full bg-red-50 border border-red-200 text-red-600 flex items-center justify-center">
            <LogOut className="w-5 h-5" />
          </div>
          <div>
            <h3 id="logout-modal-title" className="text-lg font-black text-slate-900 font-brand">
              Confirm Logout
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 mt-1">
              Are you sure you want to logout of your Project Vault session?
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={isLoggingOut}
            className="py-2.5 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-slate-700 text-xs sm:text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isLoggingOut}
            className="py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60"
          >
            {isLoggingOut ? (
              <span>Logging out...</span>
            ) : (
              <>
                <LogOut className="w-3.5 h-3.5" />
                <span>Yes, Logout</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

export default LogoutConfirmModal;
